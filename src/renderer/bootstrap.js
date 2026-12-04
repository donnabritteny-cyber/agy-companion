(function (root) {
  'use strict';
  const G = root || (typeof globalThis !== 'undefined' ? globalThis : window);
  if (!G || !G.document) return;

  const doc = G.document;
  const bootCfg = G.__agCompanionBootConfig || {};
  const cardMod = G.__agCompanionProfileCard;
  const fuMod = G.__agCompanionFollowup;
  const voiceMod = G.__agCompanionVoiceOrb;
  const pillMod = G.__agCompanionPillComposer;
  const bubbleMod = G.__agCompanionUserBubble;
  if (!cardMod) return;

  let destroyed = false;
  const bootToken = (Number(G.__agCompanionBootSeq) || 0) + 1;
  G.__agCompanionBootSeq = bootToken;
  function isStopped() {
    return destroyed || G.__agCompanionBootSeq !== bootToken;
  }
  let rpcSeq = 0;
  const pendingRpc = new Map();

  G.__agCompanionReceive = function (id, reply) {
    const entry = pendingRpc.get(id);
    if (!entry) return;
    clearTimeout(entry.timer);
    pendingRpc.delete(id);
    entry.resolve(reply);
  };

  function rpcCall(method, params = {}) {
    if (isStopped() || typeof G.__agCompanionHost !== 'function') {
      return Promise.resolve(null);
    }
    const timeoutMs = String(method || '').startsWith('accounts.') ? 15000 : 6000;
    return new Promise((resolve) => {
      const id = ++rpcSeq;
      const timer = setTimeout(() => {
        pendingRpc.delete(id);
        resolve(null);
      }, timeoutMs);
      pendingRpc.set(id, { resolve, timer });
      try {
        G.__agCompanionHost(JSON.stringify({ id, method, params }));
      } catch {
        clearTimeout(timer);
        pendingRpc.delete(id);
        resolve(null);
      }
    });
  }

  let cachedStore = null;
  let cachedSvc = null;
  let cachedAuthSvc = null;
  let storeUnsub = null;

  function ensureHostRefs() {
    if (!cachedStore || !cachedSvc || !cachedAuthSvc) {
      const candidates = [
        doc.querySelector('[aria-label="Message input"],[data-agy-original-aria-label="Message input"]'),
        doc.querySelector('a[href="/customizations"]'),
        doc.querySelector('[data-testid="settings-button"]'),
        doc.querySelector('[data-testid="new-conversation-button"]'),
        doc.querySelector('#root')?.firstElementChild,
        doc.body?.firstElementChild,
      ];
      for (const el of candidates) {
        if (!el) continue;
        let fk = '';
        try {
          fk = Object.keys(el).find((k) => k.startsWith('__reactFiber$')) || '';
        } catch {}
        for (let node = fk ? el[fk] : null; node; node = node.return) {
          const v1 = node.memoizedProps;
          const v2 = node.memoizedProps?.value;
          for (const v of [v1, v2]) {
            if (!cachedStore && v?.store && typeof v.store.getState === 'function') cachedStore = v.store;
            if (!cachedSvc && v && typeof v.retrieveUserQuotaSummary === 'function') cachedSvc = v;
            if (!cachedAuthSvc && v?.core?.authService && typeof v.core.authService.loginWithRedirect === 'function') {
              cachedAuthSvc = v.core.authService;
            }
          }
          for (let d = node.dependencies?.firstContext; d; d = d.next) {
            const mv = d.memoizedValue;
            if (!cachedStore && mv?.store && typeof mv.store.getState === 'function') cachedStore = mv.store;
            if (!cachedSvc && mv && typeof mv.retrieveUserQuotaSummary === 'function') cachedSvc = mv;
            if (
              !cachedAuthSvc &&
              mv?.core?.authService &&
              typeof mv.core.authService.loginWithRedirect === 'function'
            ) {
              cachedAuthSvc = mv.core.authService;
            }
          }
          if (cachedStore && cachedSvc && cachedAuthSvc) break;
        }
        if (cachedStore && cachedSvc && cachedAuthSvc) break;
      }
    }
    return { store: cachedStore, svc: cachedSvc, authSvc: cachedAuthSvc };
  }

  const STYLE_ID = cardMod.STYLE_ID || 'ag-cmp-profile-card-css';
  const PREFS_STORAGE_KEY = 'ag-cmp:ui-prefs:v1';
  const SETTINGS_OPEN_KEY = 'ag-cmp:settings-open';
  const SETTINGS_SEC_ID = 'ag-cmp-settings-sec';
  const BADGE_ATTR = 'data-ag-cmp-badge-style';
  const NO_TR_ATTRS = [
    ['translate', 'no'],
    ['data-no-translate', 'true'],
    ['data-ag-localization-skip', 'true'],
    ['data-agy-no-translate', 'true'],
    ['data-antigravity-zh-skip', '1'],
    ['data-ag-no-i18n', ''],
    ['data-ag-owned', '1'],
  ];

  function readStorageJson(key) {
    try {
      const st = G.localStorage;
      if (!st || typeof st.getItem !== 'function') return null;
      const raw = st.getItem(key);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      return null;
    }
  }

  function readStorageStr(key) {
    try {
      const st = G.localStorage;
      return st && typeof st.getItem === 'function' ? String(st.getItem(key) || '') : '';
    } catch {
      return '';
    }
  }

  function writeStorageStr(key, val) {
    try {
      const st = G.localStorage;
      if (st && typeof st.setItem === 'function') st.setItem(key, String(val));
    } catch {}
  }

  const FALLBACK_BUBBLE_PRESETS = {
    accent: 'var(--primary)',
    slate: '#52647A',
    ocean: '#2F6FB8',
    sage: '#3D7A64',
    sand: '#9A6B3C',
    plum: '#6F5A8E',
  };
  const FALLBACK_BUBBLE_DEFAULTS = {
    enableUserBubble: false,
    userBubbleShape: 'default',
    userBubbleLightPreset: 'accent',
    userBubbleLightColor: '#EDF3FD',
    userBubbleLightStrength: 20,
    userBubbleDarkPreset: 'slate',
    userBubbleDarkColor: '#243044',
    userBubbleDarkStrength: 32,
  };
  const normBubblePreset = (raw, def) =>
    typeof bubbleMod?.normalizePreset === 'function'
      ? bubbleMod.normalizePreset(raw, def)
      : raw === 'custom' || Object.prototype.hasOwnProperty.call(FALLBACK_BUBBLE_PRESETS, raw)
        ? raw
        : def;
  const normBubbleShape = (raw, def = 'default') =>
    typeof bubbleMod?.normalizeShape === 'function'
      ? bubbleMod.normalizeShape(raw, def)
      : raw === 'pill' || raw === 'default'
        ? raw
        : def;
  const normBubbleHex = (raw, def) => {
    if (typeof bubbleMod?.normalizeHexColor === 'function') return bubbleMod.normalizeHexColor(raw, def);
    const s = typeof raw === 'string' ? raw.trim() : '';
    return /^#[0-9a-fA-F]{6}$/.test(s) ? s.toUpperCase() : def;
  };
  const normBubbleStrength = (raw, def) => {
    if (typeof bubbleMod?.clampStrength === 'function') return bubbleMod.clampStrength(raw, def);
    let n = NaN;
    if (typeof raw === 'number') n = raw;
    else if (typeof raw === 'string' && /^-?\d+(\.\d+)?$/.test(raw.trim())) n = Number(raw.trim());
    return Number.isFinite(n) ? Math.max(10, Math.min(100, Math.round(n))) : def;
  };
  function setBubbleCssVar(el, name, val) {
    if (typeof bubbleMod?.setCssVar === 'function') {
      bubbleMod.setCssVar(el, name, val);
      return;
    }
    const st = el?.style;
    if (!st) return;
    if (typeof st.setProperty === 'function') st.setProperty(name, String(val));
    else st[name] = String(val);
  }
  function clearBubbleCssProp(el, name) {
    if (typeof bubbleMod?.removeCssVar === 'function') {
      bubbleMod.removeCssVar(el, name);
      return;
    }
    const st = el?.style;
    if (!st) return;
    if (typeof st.removeProperty === 'function') st.removeProperty(name);
    else delete st[name];
  }

  function loadInitialPrefs() {
    const hostSet = bootCfg.initialState?.settings || {};
    const stored = readStorageJson(PREFS_STORAGE_KEY) || {};
    const bDef = bubbleMod?.DEFAULT_BUBBLE_PREFS || FALLBACK_BUBBLE_DEFAULTS;
    const resolveBool = (k, def) => {
      if (typeof hostSet[k] === 'boolean') return hostSet[k];
      if (typeof stored[k] === 'boolean') return stored[k];
      return def;
    };
    const resolveVoiceVisual = () => {
      if (hostSet.voiceVisualMode === 'orb' || hostSet.voiceVisualMode === 'ambient') return hostSet.voiceVisualMode;
      if (stored.voiceVisualMode === 'orb' || stored.voiceVisualMode === 'ambient') return stored.voiceVisualMode;
      return 'orb';
    };
    const resolveStyle = () => {
      if (hostSet.tierBadgeStyle === 'pearl' || hostSet.tierBadgeStyle === 'tinted') return hostSet.tierBadgeStyle;
      if (stored.tierBadgeStyle === 'pearl' || stored.tierBadgeStyle === 'tinted') return stored.tierBadgeStyle;
      return 'pearl';
    };
    const pickHostOrStored = (k) => (hostSet[k] !== undefined ? hostSet[k] : stored[k]);
    return {
      enableProfileCard: resolveBool('enableProfileCard', true),
      enableFollowup: resolveBool('enableFollowup', true),
      enableVoiceOrb: resolveBool('enableVoiceOrb', true),
      voiceVisualMode: resolveVoiceVisual(),
      enablePillComposer: resolveBool('enablePillComposer', false),
      enableUserBubble: resolveBool('enableUserBubble', bDef.enableUserBubble),
      userBubbleShape: normBubbleShape(pickHostOrStored('userBubbleShape'), bDef.userBubbleShape),
      userBubbleLightPreset: normBubblePreset(pickHostOrStored('userBubbleLightPreset'), bDef.userBubbleLightPreset),
      userBubbleLightColor: normBubbleHex(pickHostOrStored('userBubbleLightColor'), bDef.userBubbleLightColor),
      userBubbleLightStrength: normBubbleStrength(
        pickHostOrStored('userBubbleLightStrength'),
        bDef.userBubbleLightStrength,
      ),
      userBubbleDarkPreset: normBubblePreset(pickHostOrStored('userBubbleDarkPreset'), bDef.userBubbleDarkPreset),
      userBubbleDarkColor: normBubbleHex(pickHostOrStored('userBubbleDarkColor'), bDef.userBubbleDarkColor),
      userBubbleDarkStrength: normBubbleStrength(
        pickHostOrStored('userBubbleDarkStrength'),
        bDef.userBubbleDarkStrength,
      ),
      tierBadgeStyle: resolveStyle(),
    };
  }

  let companionPrefs = loadInitialPrefs();

  function applyRootBadgeAttr() {
    const html = doc.documentElement;
    if (!html || typeof html.setAttribute !== 'function') return;
    const style = companionPrefs.tierBadgeStyle === 'tinted' ? 'tinted' : 'pearl';
    if (html.getAttribute?.(BADGE_ATTR) !== style) {
      html.setAttribute(BADGE_ATTR, style);
    }
  }

  function ensureSharedStyleElement() {
    const css = String(bootCfg.cssText || '');
    if (!css || typeof doc.getElementById !== 'function' || typeof doc.createElement !== 'function') return;
    let styleEl = doc.getElementById(STYLE_ID) || null;
    if (!styleEl) {
      styleEl = doc.createElement('style');
      styleEl.id = STYLE_ID;
      for (const [k, v] of NO_TR_ATTRS) styleEl.setAttribute?.(k, v);
      styleEl.textContent = css;
      (doc.head || doc.documentElement)?.appendChild?.(styleEl);
    } else if (styleEl.textContent !== css) {
      styleEl.textContent = css;
    }
  }

  function findAppearancePanel(targetDoc) {
    if (!targetDoc || typeof targetDoc.querySelectorAll !== 'function') return null;
    const appearanceTitles = new Set(['appearance', '外观', '外觀', '外観']);
    const h2s = targetDoc.querySelectorAll('[role="dialog"] h2') || [];
    for (let i = 0; i < h2s.length; i++) {
      const h2 = h2s[i];
      const text = String(h2?.textContent || '').trim().toLowerCase();
      if (appearanceTitles.has(text)) {
        const panel = h2.closest?.('div.p-6') || h2.parentElement?.parentElement || null;
        if (panel) return panel;
      }
    }
    const dialogs = targetDoc.querySelectorAll('[role="dialog"]') || [];
    const lightRe = /^(?:light\s*theme|浅色主题|淺色主題|ライトテーマ)$/i;
    const darkRe = /^(?:dark\s*theme|深色主题|深色主題|ダークテーマ)$/i;
    for (let i = 0; i < dialogs.length; i++) {
      const dlg = dialogs[i];
      if (!dlg || typeof dlg.querySelectorAll !== 'function') continue;
      const headings = dlg.querySelectorAll('h1, h2, h3, h4, span, div') || [];
      let hasLight = false;
      let hasDark = false;
      let anchorHeading = null;
      for (let j = 0; j < headings.length; j++) {
        const node = headings[j];
        const t = String(node?.textContent || '').trim();
        if (!t || t.length > 32) continue;
        if (lightRe.test(t)) {
          hasLight = true;
          if (!anchorHeading) anchorHeading = node;
        } else if (darkRe.test(t)) {
          hasDark = true;
        }
        if (hasLight && hasDark) break;
      }
      if (hasLight && hasDark && anchorHeading) {
        const p6 = anchorHeading.closest?.('div.p-6');
        if (p6) return p6;
        return anchorHeading.parentElement?.parentElement?.parentElement || anchorHeading.parentElement || dlg;
      }
    }
    return null;
  }

  function createSettingsPanelController(opts = {}) {
    const targetDoc = opts.doc || doc;
    const getPrefs = typeof opts.getPrefs === 'function' ? opts.getPrefs : () => companionPrefs;
    const onUpdate = typeof opts.onUpdate === 'function' ? opts.onUpdate : () => {};
    const getLang = typeof opts.getLang === 'function' ? opts.getLang : () => 'zh-CN';
    const isStopped = typeof opts.isDestroyed === 'function' ? opts.isDestroyed : () => destroyed;
    const pluginVersion = String(opts.version || bootCfg.version || '0.1.0');

    let secEl = null;
    let headBtn = null;
    let bodyEl = null;
    let summaryEl = null;
    let profLblEl = null;
    let profSwitchEl = null;
    let fuLblEl = null;
    let fuSwitchEl = null;
    let voLblEl = null;
    let voSwitchEl = null;
    let voiceStyleRowEl = null;
    let voiceStyleLblEl = null;
    let voiceOrbModeBtnEl = null;
    let voiceOrbModeLblEl = null;
    let voiceAmbientModeBtnEl = null;
    let voiceAmbientModeLblEl = null;
    let pillCompLblEl = null;
    let pillCompSwitchEl = null;
    let bubbleLblEl = null;
    let bubbleSwitchEl = null;
    let bubblePanelEl = null;
    let bubbleTabLightBtn = null;
    let bubbleTabLightLbl = null;
    let bubbleTabDarkBtn = null;
    let bubbleTabDarkLbl = null;
    let bubbleAccentBtn = null;
    let bubbleAccentLbl = null;
    let bubbleSwatchBtns = [];
    let bubbleCustomLabel = null;
    let bubbleCustomDot = null;
    let bubbleCustomLbl = null;
    let bubbleColorInput = null;
    let bubbleStrengthLblEl = null;
    let bubbleStrengthInput = null;
    let bubbleStrengthValEl = null;
    let bubbleShapeLblEl = null;
    let bubbleShapeDefaultBtn = null;
    let bubbleShapeDefaultLbl = null;
    let bubbleShapePillBtn = null;
    let bubbleShapePillLbl = null;
    let bubblePreviewStageEl = null;
    let bubblePreviewEl = null;
    let badgeRowEl = null;
    let badgeLblEl = null;
    let pearlBtnEl = null;
    let pearlLblEl = null;
    let tintedBtnEl = null;
    let tintedLblEl = null;
    let isOpen = ['1', 'true'].includes(readStorageStr(SETTINGS_OPEN_KEY));
    let activeBubbleTab = detectHostTheme();

    function detectHostTheme() {
      const html = targetDoc?.documentElement;
      if (!html) return 'light';
      const tokens = String(html.className || '').split(/\s+/);
      const csTheme = String(html.getAttribute?.('data-ag-cs-theme') || '').toLowerCase();
      if (tokens.includes('dark') || csTheme === 'dark') return 'dark';
      if (tokens.includes('light') || csTheme === 'light') return 'light';
      try {
        if (G.matchMedia?.('(prefers-color-scheme: dark)')?.matches) return 'dark';
      } catch {}
      return 'light';
    }

    function markNoTr(el) {
      if (el && typeof el.setAttribute === 'function') {
        for (const [k, v] of NO_TR_ATTRS) el.setAttribute(k, v);
      }
      return el;
    }

    function createSvgEl(tag, attrs = {}) {
      const ns = 'http://www.w3.org/2000/svg';
      const el = typeof targetDoc.createElementNS === 'function' ? targetDoc.createElementNS(ns, tag) : targetDoc.createElement(tag);
      for (const [k, v] of Object.entries(attrs)) {
        if (v !== undefined && v !== null) el.setAttribute?.(k, String(v));
      }
      return el;
    }

    function buildBrandLogoSvg() {
      const svg = createSvgEl('svg', {
        class: 'ag-cmp-set-logo',
        viewBox: '0 0 128 128',
        width: '18',
        height: '18',
        fill: 'none',
        'aria-hidden': 'true',
      });
      const defs = createSvgEl('defs');
      const gTop = createSvgEl('linearGradient', { id: 'ag-cmp-set-logo-top', x1: '20', y1: '24', x2: '108', y2: '52', gradientUnits: 'userSpaceOnUse' });
      gTop.appendChild(createSvgEl('stop', { offset: '0%', 'stop-color': '#3B82F6' }));
      gTop.appendChild(createSvgEl('stop', { offset: '100%', 'stop-color': '#8B5CF6' }));
      const gBot = createSvgEl('linearGradient', { id: 'ag-cmp-set-logo-bot', x1: '20', y1: '76', x2: '108', y2: '104', gradientUnits: 'userSpaceOnUse' });
      gBot.appendChild(createSvgEl('stop', { offset: '0%', 'stop-color': '#10B981' }));
      gBot.appendChild(createSvgEl('stop', { offset: '100%', 'stop-color': '#06B6D4' }));
      const gStar = createSvgEl('linearGradient', { id: 'ag-cmp-set-logo-star', x1: '44', y1: '44', x2: '84', y2: '84', gradientUnits: 'userSpaceOnUse' });
      gStar.appendChild(createSvgEl('stop', { offset: '0%', 'stop-color': '#60A5FA' }));
      gStar.appendChild(createSvgEl('stop', { offset: '50%', 'stop-color': '#A78BFA' }));
      gStar.appendChild(createSvgEl('stop', { offset: '100%', 'stop-color': '#34D399' }));
      defs.appendChild(gTop);
      defs.appendChild(gBot);
      defs.appendChild(gStar);
      svg.appendChild(defs);
      svg.appendChild(createSvgEl('path', { d: 'M 24.4 42.3 A 44 44 0 0 1 103.6 42.3', stroke: '#94A3B8', 'stroke-opacity': '0.28', 'stroke-width': '11', 'stroke-linecap': 'round' }));
      svg.appendChild(createSvgEl('path', { d: 'M 24.4 42.3 A 44 44 0 0 1 92.8 30.8', stroke: 'url(#ag-cmp-set-logo-top)', 'stroke-width': '11', 'stroke-linecap': 'round' }));
      svg.appendChild(createSvgEl('path', { d: 'M 20.6 71.2 A 44 44 0 0 0 107.4 71.2', stroke: '#94A3B8', 'stroke-opacity': '0.28', 'stroke-width': '11', 'stroke-linecap': 'round' }));
      svg.appendChild(createSvgEl('path', { d: 'M 20.6 71.2 A 44 44 0 0 0 88.0 100.9', stroke: 'url(#ag-cmp-set-logo-bot)', 'stroke-width': '11', 'stroke-linecap': 'round' }));
      svg.appendChild(createSvgEl('path', { d: 'M 64 40 C 66.2 53.8 74.2 61.8 88 64 C 74.2 66.2 66.2 74.2 64 88 C 61.8 74.2 53.8 66.2 40 64 C 53.8 61.8 61.8 53.8 64 40 Z', fill: 'url(#ag-cmp-set-logo-star)' }));
      return svg;
    }

    function buildChevronSvg() {
      const svg = createSvgEl('svg', {
        class: 'ag-cmp-set-chev',
        viewBox: '0 0 24 24',
        width: '14',
        height: '14',
        fill: 'none',
        stroke: 'currentColor',
        'stroke-width': '2',
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
        'aria-hidden': 'true',
      });
      svg.appendChild(createSvgEl('polyline', { points: '6 9 12 15 18 9' }));
      return svg;
    }

    function buildThemeIconSvg(theme) {
      const svg = createSvgEl('svg', {
        class: 'ag-cmp-bubble-tab-ico',
        viewBox: '0 0 24 24',
        width: '12',
        height: '12',
        fill: 'none',
        stroke: 'currentColor',
        'stroke-width': '2',
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
        'aria-hidden': 'true',
      });
      if (theme === 'dark') {
        svg.appendChild(createSvgEl('path', { d: 'M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z' }));
      } else {
        svg.appendChild(createSvgEl('circle', { cx: '12', cy: '12', r: '4' }));
        svg.appendChild(
          createSvgEl('path', {
            d: 'M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41',
          }),
        );
      }
      return svg;
    }

    function getLocaleText() {
      const i18n = G.__agCompanionI18n;
      return i18n ? i18n.getLocale(getLang()) : {};
    }

    function formatSummary(prefs, txt) {
      const cardOn = prefs.enableProfileCard !== false;
      const fuOn = prefs.enableFollowup !== false;
      const voOn = prefs.enableVoiceOrb !== false;
      const activeCount = (cardOn ? 1 : 0) + (fuOn ? 1 : 0) + (voOn ? 1 : 0);
      let base = '';
      if (activeCount === 3) base = txt.settingsSummaryAll || '全部开启';
      else if (activeCount === 0) base = txt.settingsSummaryOff || '已关闭';
      else if (cardOn && activeCount === 1) base = txt.settingsSummaryCardOnly || '仅账号卡片';
      else if (fuOn && activeCount === 1) base = txt.settingsSummaryFollowupOnly || '仅跟进';
      else if (voOn && activeCount === 1) base = txt.settingsRowVoiceOrb || '语音通话球体';
      else base = `${activeCount}/3`;
      if (!cardOn) return base;
      const styleLabel =
        prefs.tierBadgeStyle === 'tinted' ? txt.settingsBadgeTinted || '描边' : txt.settingsBadgePearl || '珠光';
      return `${base} · ${styleLabel}`;
    }

    function findAnchorContainer(panel) {
      const all = panel?.querySelectorAll?.('div.space-y-2') || [];
      let lastTop = null;
      for (let i = 0; i < all.length; i++) {
        const s = all[i];
        if (!s || s.id === SETTINGS_SEC_ID || s.id?.startsWith?.('ag-cmp-')) continue;
        if (s.parentElement?.closest?.('div.space-y-2')) continue;
        lastTop = s;
      }
      return lastTop?.parentElement || panel;
    }

    function cleanupStaleSections(keepEl) {
      const stale = targetDoc?.querySelectorAll?.(`#${SETTINGS_SEC_ID}`) || [];
      for (let i = 0; i < stale.length; i++) {
        if (stale[i] && stale[i] !== keepEl) stale[i].remove?.();
      }
    }

    function ensureDom() {
      if (secEl) return secEl;
      if (typeof targetDoc.createElement !== 'function') return null;

      const sec = targetDoc.createElement('div');
      sec.id = SETTINGS_SEC_ID;
      sec.className = 'space-y-2 ag-cmp-set-sec';
      sec.setAttribute('data-testid', 'ag-cmp-settings-section');
      markNoTr(sec);

      const card = targetDoc.createElement('div');
      card.className = 'ag-cmp-set-card';

      const head = targetDoc.createElement('button');
      head.type = 'button';
      head.className = 'ag-cmp-set-head';
      head.setAttribute('data-testid', 'ag-cmp-settings-toggle');

      const left = targetDoc.createElement('span');
      left.className = 'ag-cmp-set-title-wrap';
      left.appendChild(buildBrandLogoSvg());

      const titleSpan = targetDoc.createElement('span');
      titleSpan.className = 'ag-cmp-set-title';
      titleSpan.textContent = 'Agy Companion';
      left.appendChild(titleSpan);

      const verSpan = targetDoc.createElement('span');
      verSpan.className = 'ag-cmp-set-ver';
      verSpan.textContent = `v${pluginVersion}`;
      left.appendChild(verSpan);

      const right = targetDoc.createElement('span');
      right.className = 'ag-cmp-set-head-right';
      const sumSpan = targetDoc.createElement('span');
      sumSpan.className = 'ag-cmp-set-summary';
      right.appendChild(sumSpan);
      right.appendChild(buildChevronSvg());

      head.appendChild(left);
      head.appendChild(right);

      const body = targetDoc.createElement('div');
      body.className = 'ag-cmp-set-body';

      const makeToggleRow = (key, testId) => {
        const row = targetDoc.createElement('div');
        row.className = 'ag-cmp-set-row';
        row.setAttribute('data-setting', key);

        const lbl = targetDoc.createElement('span');
        lbl.className = 'ag-cmp-set-row-lbl';

        const sw = targetDoc.createElement('button');
        sw.type = 'button';
        sw.className = 'ag-cmp-set-switch';
        sw.setAttribute('role', 'switch');
        sw.setAttribute('data-testid', testId);
        sw.addEventListener('click', (ev) => {
          ev.stopPropagation();
          const cur = getPrefs();
          onUpdate({ [key]: cur[key] === false });
        });

        row.appendChild(lbl);
        row.appendChild(sw);
        return { row, lbl, sw };
      };

      const profRow = makeToggleRow('enableProfileCard', 'ag-cmp-toggle-profile-card');
      const fuRow = makeToggleRow('enableFollowup', 'ag-cmp-toggle-followup');
      const voRow = makeToggleRow('enableVoiceOrb', 'ag-cmp-toggle-voice-orb');

      const makeSegBtn = (key, val, testId, swatchStyle = null) => {
        const btn = targetDoc.createElement('button');
        btn.type = 'button';
        btn.className = 'ag-cmp-set-seg-btn';
        btn.setAttribute('data-testid', testId);
        btn.setAttribute('data-value', val);
        if (swatchStyle) {
          const swatch = targetDoc.createElement('span');
          swatch.className = 'ag-cmp-set-swatch';
          swatch.setAttribute('data-style', swatchStyle);
          swatch.textContent = 'Pro';
          btn.appendChild(swatch);
        }
        const lbl = targetDoc.createElement('span');
        btn.appendChild(lbl);
        btn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          onUpdate({ [key]: val });
        });
        return { btn, lbl };
      };

      const vStyleRow = targetDoc.createElement('div');
      vStyleRow.className = 'ag-cmp-set-row';
      vStyleRow.setAttribute('data-setting', 'voiceVisualMode');
      const vStyleLbl = targetDoc.createElement('span');
      vStyleLbl.className = 'ag-cmp-set-row-lbl';
      const vStyleSeg = targetDoc.createElement('div');
      vStyleSeg.className = 'ag-cmp-set-seg';
      const vOrbOpt = makeSegBtn('voiceVisualMode', 'orb', 'ag-cmp-voice-mode-orb');
      const vAmbOpt = makeSegBtn('voiceVisualMode', 'ambient', 'ag-cmp-voice-mode-ambient');
      vStyleSeg.appendChild(vOrbOpt.btn);
      vStyleSeg.appendChild(vAmbOpt.btn);
      vStyleRow.appendChild(vStyleLbl);
      vStyleRow.appendChild(vStyleSeg);

      const pillRow = makeToggleRow('enablePillComposer', 'ag-cmp-toggle-pill-composer');
      const bubbleRow = makeToggleRow('enableUserBubble', 'ag-cmp-toggle-user-bubble');

      const BUBBLE_SWATCH_KEYS = ['slate', 'ocean', 'sage', 'sand', 'plum'];
      const BUBBLE_PRESET_MAP = bubbleMod?.PRESETS || FALLBACK_BUBBLE_PRESETS;
      const bubbleFieldKeys = (theme) =>
        theme === 'dark'
          ? {
              presetKey: 'userBubbleDarkPreset',
              colorKey: 'userBubbleDarkColor',
              strengthKey: 'userBubbleDarkStrength',
            }
          : {
              presetKey: 'userBubbleLightPreset',
              colorKey: 'userBubbleLightColor',
              strengthKey: 'userBubbleLightStrength',
            };

      const bubblePanel = targetDoc.createElement('div');
      bubblePanel.className = 'ag-cmp-bubble-panel';
      bubblePanel.setAttribute('data-testid', 'ag-cmp-user-bubble-panel');

      const bubbleBar = targetDoc.createElement('div');
      bubbleBar.className = 'ag-cmp-bubble-bar';

      const themeSeg = targetDoc.createElement('div');
      themeSeg.className = 'ag-cmp-set-seg ag-cmp-bubble-theme-seg';
      const makeThemeTabBtn = (theme, testId) => {
        const btn = targetDoc.createElement('button');
        btn.type = 'button';
        btn.className = 'ag-cmp-set-seg-btn';
        btn.setAttribute('data-testid', testId);
        btn.setAttribute('data-theme-tab', theme);
        btn.appendChild(buildThemeIconSvg(theme));
        const lbl = targetDoc.createElement('span');
        btn.appendChild(lbl);
        btn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          if (activeBubbleTab !== theme) {
            activeBubbleTab = theme;
            renderState();
          }
        });
        return { btn, lbl };
      };
      const tabLight = makeThemeTabBtn('light', 'ag-cmp-bubble-tab-light');
      const tabDark = makeThemeTabBtn('dark', 'ag-cmp-bubble-tab-dark');
      themeSeg.appendChild(tabLight.btn);
      themeSeg.appendChild(tabDark.btn);

      const palette = targetDoc.createElement('div');
      palette.className = 'ag-cmp-bubble-palette';

      const accentBtn = targetDoc.createElement('button');
      accentBtn.type = 'button';
      accentBtn.className = 'ag-cmp-bubble-pill';
      accentBtn.setAttribute('data-testid', 'ag-cmp-bubble-preset-accent');
      accentBtn.setAttribute('data-preset', 'accent');
      const accentDot = targetDoc.createElement('span');
      accentDot.className = 'ag-cmp-bubble-pill-dot ag-cmp-bubble-accent-dot';
      const accentLbl = targetDoc.createElement('span');
      accentBtn.appendChild(accentDot);
      accentBtn.appendChild(accentLbl);
      accentBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const { presetKey } = bubbleFieldKeys(activeBubbleTab);
        onUpdate({ [presetKey]: 'accent' });
      });

      const sep1 = targetDoc.createElement('span');
      sep1.className = 'ag-cmp-bubble-sep';
      sep1.setAttribute('aria-hidden', 'true');

      palette.appendChild(accentBtn);
      palette.appendChild(sep1);

      const swatchBtns = BUBBLE_SWATCH_KEYS.map((key) => {
        const btn = targetDoc.createElement('button');
        btn.type = 'button';
        btn.className = 'ag-cmp-bubble-dot-btn';
        btn.setAttribute('data-testid', `ag-cmp-bubble-preset-${key}`);
        btn.setAttribute('data-preset', key);
        btn.style.backgroundColor = BUBBLE_PRESET_MAP[key] || '#52647A';
        btn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          const { presetKey } = bubbleFieldKeys(activeBubbleTab);
          onUpdate({ [presetKey]: key });
        });
        palette.appendChild(btn);
        return { key, btn };
      });

      const sep2 = targetDoc.createElement('span');
      sep2.className = 'ag-cmp-bubble-sep';
      sep2.setAttribute('aria-hidden', 'true');
      palette.appendChild(sep2);

      const customLabel = targetDoc.createElement('label');
      customLabel.className = 'ag-cmp-bubble-pill ag-cmp-bubble-custom';
      customLabel.setAttribute('data-testid', 'ag-cmp-bubble-preset-custom');
      customLabel.setAttribute('data-preset', 'custom');
      const customDot = targetDoc.createElement('span');
      customDot.className = 'ag-cmp-bubble-pill-dot ag-cmp-bubble-custom-dot';
      const customLbl = targetDoc.createElement('span');
      const colorInput = targetDoc.createElement('input');
      colorInput.type = 'color';
      colorInput.className = 'ag-cmp-bubble-color-input';
      colorInput.setAttribute('data-testid', 'ag-cmp-bubble-color-input');
      customLabel.appendChild(customDot);
      customLabel.appendChild(customLbl);
      customLabel.appendChild(colorInput);
      customLabel.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const { presetKey } = bubbleFieldKeys(activeBubbleTab);
        if (getPrefs()[presetKey] !== 'custom') {
          onUpdate({ [presetKey]: 'custom' });
        }
      });
      const handleColorPick = (deferRpc) => {
        const { presetKey, colorKey } = bubbleFieldKeys(activeBubbleTab);
        const cur = getPrefs();
        const hex = normBubbleHex(colorInput.value, cur[colorKey]);
        onUpdate({ [presetKey]: 'custom', [colorKey]: hex }, deferRpc ? { deferRpc: true } : undefined);
      };
      colorInput.addEventListener('click', (ev) => ev.stopPropagation());
      colorInput.addEventListener('input', () => handleColorPick(true));
      colorInput.addEventListener('change', () => handleColorPick(false));
      palette.appendChild(customLabel);

      bubbleBar.appendChild(themeSeg);
      bubbleBar.appendChild(palette);

      const sliderRow = targetDoc.createElement('div');
      sliderRow.className = 'ag-cmp-bubble-slider-row';
      const sliderLbl = targetDoc.createElement('span');
      sliderLbl.className = 'ag-cmp-bubble-slider-lbl';
      const strengthInput = targetDoc.createElement('input');
      strengthInput.type = 'range';
      strengthInput.min = '10';
      strengthInput.max = '100';
      strengthInput.step = '1';
      strengthInput.className = 'ag-cmp-bubble-range';
      strengthInput.setAttribute('data-testid', 'ag-cmp-bubble-strength');
      const sliderVal = targetDoc.createElement('span');
      sliderVal.className = 'ag-cmp-bubble-slider-val';
      sliderVal.setAttribute('data-testid', 'ag-cmp-bubble-strength-val');
      const handleStrengthChange = (deferRpc) => {
        const { strengthKey } = bubbleFieldKeys(activeBubbleTab);
        const defVal = activeBubbleTab === 'dark' ? 32 : 20;
        const val = normBubbleStrength(strengthInput.value, defVal);
        onUpdate({ [strengthKey]: val }, deferRpc ? { deferRpc: true } : undefined);
      };
      strengthInput.addEventListener('click', (ev) => ev.stopPropagation());
      strengthInput.addEventListener('input', () => handleStrengthChange(true));
      strengthInput.addEventListener('change', () => handleStrengthChange(false));
      sliderRow.appendChild(sliderLbl);
      sliderRow.appendChild(strengthInput);
      sliderRow.appendChild(sliderVal);

      const shapeRow = targetDoc.createElement('div');
      shapeRow.className = 'ag-cmp-bubble-shape-row';
      shapeRow.setAttribute('data-setting', 'userBubbleShape');
      const shapeLbl = targetDoc.createElement('span');
      shapeLbl.className = 'ag-cmp-bubble-slider-lbl';
      const shapeSeg = targetDoc.createElement('div');
      shapeSeg.className = 'ag-cmp-set-seg';
      const shapeDefault = makeSegBtn('userBubbleShape', 'default', 'ag-cmp-bubble-shape-default');
      const shapePill = makeSegBtn('userBubbleShape', 'pill', 'ag-cmp-bubble-shape-pill');
      shapeSeg.appendChild(shapeDefault.btn);
      shapeSeg.appendChild(shapePill.btn);
      shapeRow.appendChild(shapeLbl);
      shapeRow.appendChild(shapeSeg);

      const previewStage = targetDoc.createElement('div');
      previewStage.className = 'ag-cmp-bubble-stage';
      previewStage.setAttribute('data-testid', 'ag-cmp-bubble-preview-stage');
      const previewBubble = targetDoc.createElement('div');
      previewBubble.className = 'ag-cmp-bubble-preview';
      previewBubble.setAttribute('data-testid', 'ag-cmp-bubble-preview');
      previewStage.appendChild(previewBubble);

      bubblePanel.appendChild(bubbleBar);
      bubblePanel.appendChild(sliderRow);
      bubblePanel.appendChild(shapeRow);
      bubblePanel.appendChild(previewStage);

      const bRow = targetDoc.createElement('div');
      bRow.className = 'ag-cmp-set-row';
      bRow.setAttribute('data-setting', 'tierBadgeStyle');
      const bLbl = targetDoc.createElement('span');
      bLbl.className = 'ag-cmp-set-row-lbl';
      const seg = targetDoc.createElement('div');
      seg.className = 'ag-cmp-set-seg';
      const pearl = makeSegBtn('tierBadgeStyle', 'pearl', 'ag-cmp-badge-pearl', 'pearl');
      const tinted = makeSegBtn('tierBadgeStyle', 'tinted', 'ag-cmp-badge-tinted', 'tinted');
      seg.appendChild(pearl.btn);
      seg.appendChild(tinted.btn);
      bRow.appendChild(bLbl);
      bRow.appendChild(seg);

      body.appendChild(profRow.row);
      body.appendChild(fuRow.row);
      body.appendChild(voRow.row);
      body.appendChild(vStyleRow);
      body.appendChild(pillRow.row);
      body.appendChild(bubbleRow.row);
      body.appendChild(bubblePanel);
      body.appendChild(bRow);

      head.addEventListener('click', (ev) => {
        ev.stopPropagation();
        isOpen = !isOpen;
        writeStorageStr(SETTINGS_OPEN_KEY, isOpen ? '1' : '0');
        sync();
      });

      card.appendChild(head);
      card.appendChild(body);
      sec.appendChild(card);

      secEl = sec;
      headBtn = head;
      bodyEl = body;
      summaryEl = sumSpan;
      profLblEl = profRow.lbl;
      profSwitchEl = profRow.sw;
      fuLblEl = fuRow.lbl;
      fuSwitchEl = fuRow.sw;
      voLblEl = voRow.lbl;
      voSwitchEl = voRow.sw;
      voiceStyleRowEl = vStyleRow;
      voiceStyleLblEl = vStyleLbl;
      voiceOrbModeBtnEl = vOrbOpt.btn;
      voiceOrbModeLblEl = vOrbOpt.lbl;
      voiceAmbientModeBtnEl = vAmbOpt.btn;
      voiceAmbientModeLblEl = vAmbOpt.lbl;
      pillCompLblEl = pillRow.lbl;
      pillCompSwitchEl = pillRow.sw;
      bubbleLblEl = bubbleRow.lbl;
      bubbleSwitchEl = bubbleRow.sw;
      bubblePanelEl = bubblePanel;
      bubbleTabLightBtn = tabLight.btn;
      bubbleTabLightLbl = tabLight.lbl;
      bubbleTabDarkBtn = tabDark.btn;
      bubbleTabDarkLbl = tabDark.lbl;
      bubbleAccentBtn = accentBtn;
      bubbleAccentLbl = accentLbl;
      bubbleSwatchBtns = swatchBtns;
      bubbleCustomLabel = customLabel;
      bubbleCustomDot = customDot;
      bubbleCustomLbl = customLbl;
      bubbleColorInput = colorInput;
      bubbleStrengthLblEl = sliderLbl;
      bubbleStrengthInput = strengthInput;
      bubbleStrengthValEl = sliderVal;
      bubbleShapeLblEl = shapeLbl;
      bubbleShapeDefaultBtn = shapeDefault.btn;
      bubbleShapeDefaultLbl = shapeDefault.lbl;
      bubbleShapePillBtn = shapePill.btn;
      bubbleShapePillLbl = shapePill.lbl;
      bubblePreviewStageEl = previewStage;
      bubblePreviewEl = previewBubble;
      badgeRowEl = bRow;
      badgeLblEl = bLbl;
      pearlBtnEl = pearl.btn;
      pearlLblEl = pearl.lbl;
      tintedBtnEl = tinted.btn;
      tintedLblEl = tinted.lbl;
      return sec;
    }

    function renderState() {
      if (!secEl) return;
      const prefs = getPrefs();
      const txt = getLocaleText();
      const cardOn = prefs.enableProfileCard !== false;
      const fuOn = prefs.enableFollowup !== false;
      const voOn = prefs.enableVoiceOrb !== false;
      const voiceVisual = prefs.voiceVisualMode === 'ambient' ? 'ambient' : 'orb';
      const badgeStyle = prefs.tierBadgeStyle === 'tinted' ? 'tinted' : 'pearl';

      headBtn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
      bodyEl.hidden = !isOpen;
      summaryEl.textContent = formatSummary(prefs, txt);

      profLblEl.textContent = txt.settingsRowProfileCard || '左下角账号卡片';
      profSwitchEl.setAttribute('aria-checked', cardOn ? 'true' : 'false');
      profSwitchEl.setAttribute('aria-label', profLblEl.textContent);

      fuLblEl.textContent = txt.settingsRowFollowup || '跟进功能';
      fuSwitchEl.setAttribute('aria-checked', fuOn ? 'true' : 'false');
      fuSwitchEl.setAttribute('aria-label', fuLblEl.textContent);

      if (voLblEl && voSwitchEl) {
        voLblEl.textContent = txt.settingsRowVoiceOrb || '语音通话球体';
        voSwitchEl.setAttribute('aria-checked', voOn ? 'true' : 'false');
        voSwitchEl.setAttribute('aria-label', voLblEl.textContent);
      }

      if (voiceStyleRowEl) {
        voiceStyleLblEl.textContent = txt.settingsRowVoiceStyle || '语音通话形态';
        if (voOn) voiceStyleRowEl.removeAttribute('data-dimmed');
        else voiceStyleRowEl.setAttribute('data-dimmed', '1');
        voiceOrbModeLblEl.textContent = txt.settingsVoiceModeOrb || '粒子球';
        voiceAmbientModeLblEl.textContent = txt.settingsVoiceModeAmbient || '背景光晕';
        voiceOrbModeBtnEl.setAttribute('data-active', voiceVisual === 'orb' ? '1' : '0');
        voiceAmbientModeBtnEl.setAttribute('data-active', voiceVisual === 'ambient' ? '1' : '0');
      }

      if (pillCompLblEl && pillCompSwitchEl) {
        const pillOn = prefs.enablePillComposer === true;
        pillCompLblEl.textContent = txt.settingsRowPillComposer || '极简胶囊输入框';
        pillCompSwitchEl.setAttribute('aria-checked', pillOn ? 'true' : 'false');
        pillCompSwitchEl.setAttribute('aria-label', pillCompLblEl.textContent);
      }

      if (bubbleLblEl && bubbleSwitchEl && bubblePanelEl) {
        const bubbleOn = prefs.enableUserBubble === true;
        bubbleLblEl.textContent = txt.settingsRowUserBubble || '用户消息气泡';
        bubbleSwitchEl.setAttribute('aria-checked', bubbleOn ? 'true' : 'false');
        bubbleSwitchEl.setAttribute('aria-label', bubbleLblEl.textContent);
        bubblePanelEl.hidden = !bubbleOn;

        bubbleTabLightLbl.textContent = txt.settingsBubbleLight || '浅色';
        bubbleTabDarkLbl.textContent = txt.settingsBubbleDark || '深色';
        bubbleTabLightBtn.setAttribute('data-active', activeBubbleTab === 'light' ? '1' : '0');
        bubbleTabDarkBtn.setAttribute('data-active', activeBubbleTab === 'dark' ? '1' : '0');

        const isDarkTab = activeBubbleTab === 'dark';
        const bDef = bubbleMod?.DEFAULT_BUBBLE_PREFS || FALLBACK_BUBBLE_DEFAULTS;
        const rawPreset = isDarkTab ? prefs.userBubbleDarkPreset : prefs.userBubbleLightPreset;
        const rawColor = isDarkTab ? prefs.userBubbleDarkColor : prefs.userBubbleLightColor;
        const rawStrength = isDarkTab ? prefs.userBubbleDarkStrength : prefs.userBubbleLightStrength;
        const vars =
          typeof bubbleMod?.computeBubbleThemeVars === 'function'
            ? bubbleMod.computeBubbleThemeVars(activeBubbleTab, prefs)
            : {
                preset: normBubblePreset(rawPreset, isDarkTab ? bDef.userBubbleDarkPreset : bDef.userBubbleLightPreset),
                color: normBubbleHex(rawColor, isDarkTab ? bDef.userBubbleDarkColor : bDef.userBubbleLightColor),
                strength: normBubbleStrength(
                  rawStrength,
                  isDarkTab ? bDef.userBubbleDarkStrength : bDef.userBubbleLightStrength,
                ),
                fg: '',
              };
        if (!vars.tint) {
          vars.tint =
            vars.preset === 'custom' ? vars.color : FALLBACK_BUBBLE_PRESETS[vars.preset] || FALLBACK_BUBBLE_PRESETS.accent;
          vars.borderStrength = Math.min(100, vars.strength + 16);
        }

        bubbleAccentLbl.textContent = txt.settingsBubbleAccent || '强调色';
        bubbleAccentBtn.setAttribute('data-active', vars.preset === 'accent' ? '1' : '0');
        const labelKeyMap = {
          slate: ['settingsBubblePresetSlate', 'Slate'],
          ocean: ['settingsBubblePresetOcean', 'Ocean'],
          sage: ['settingsBubblePresetSage', 'Sage'],
          sand: ['settingsBubblePresetSand', 'Sand'],
          plum: ['settingsBubblePresetPlum', 'Plum'],
        };
        for (const item of bubbleSwatchBtns) {
          const [lk, fallbackName] = labelKeyMap[item.key] || ['', item.key];
          const label = txt[lk] || fallbackName;
          item.btn.setAttribute('data-active', vars.preset === item.key ? '1' : '0');
          item.btn.setAttribute('title', label);
          item.btn.setAttribute('aria-label', label);
        }
        bubbleCustomLbl.textContent = txt.settingsBubbleCustom || '自定义';
        bubbleCustomLabel.setAttribute('data-active', vars.preset === 'custom' ? '1' : '0');
        bubbleCustomDot.style.backgroundColor = vars.color;
        bubbleColorInput.value = vars.color;
        bubbleColorInput.setAttribute('value', vars.color);
        bubbleColorInput.setAttribute('aria-label', bubbleCustomLbl.textContent);

        bubbleStrengthLblEl.textContent = txt.settingsBubbleStrength || '混合强度';
        bubbleStrengthInput.value = String(vars.strength);
        bubbleStrengthInput.setAttribute('aria-label', bubbleStrengthLblEl.textContent);
        setBubbleCssVar(bubbleStrengthInput, '--ag-cmp-range-pct', `${Math.round(((vars.strength - 10) / 90) * 100)}%`);
        bubbleStrengthValEl.textContent =
          vars.strength >= 100 ? `100% ${txt.settingsBubbleSolid || '实色'}` : `${vars.strength}%`;

        const shape = normBubbleShape(prefs.userBubbleShape, bDef.userBubbleShape);
        bubbleShapeLblEl.textContent = txt.settingsBubbleShape || '气泡形状';
        bubbleShapeDefaultLbl.textContent = txt.settingsBubbleShapeDefault || '默认';
        bubbleShapePillLbl.textContent = txt.settingsBubbleShapePill || '胶囊';
        bubbleShapeDefaultBtn.setAttribute('data-active', shape === 'default' ? '1' : '0');
        bubbleShapePillBtn.setAttribute('data-active', shape === 'pill' ? '1' : '0');

        bubblePreviewStageEl.setAttribute('data-preview-theme', activeBubbleTab);
        bubblePreviewEl.setAttribute('data-shape', shape);
        setBubbleCssVar(bubblePreviewEl, '--ag-cmp-pv-tint', vars.tint);
        setBubbleCssVar(bubblePreviewEl, '--ag-cmp-pv-strength', `${vars.strength}%`);
        setBubbleCssVar(bubblePreviewEl, '--ag-cmp-pv-border-strength', `${vars.borderStrength}%`);
        if (vars.fg) setBubbleCssVar(bubblePreviewEl, '--ag-cmp-pv-fg', vars.fg);
        else clearBubbleCssProp(bubblePreviewEl, '--ag-cmp-pv-fg');
        bubblePreviewEl.textContent = txt.settingsBubblePreview || '帮我检查一下这段实现有没有边界问题';
      }

      badgeLblEl.textContent = txt.settingsRowBadgeStyle || 'Pro 标签样式';
      if (cardOn) badgeRowEl.removeAttribute('data-dimmed');
      else badgeRowEl.setAttribute('data-dimmed', '1');

      pearlLblEl.textContent = txt.settingsBadgePearl || '珠光';
      tintedLblEl.textContent = txt.settingsBadgeTinted || '描边';
      pearlBtnEl.setAttribute('data-active', badgeStyle === 'pearl' ? '1' : '0');
      tintedBtnEl.setAttribute('data-active', badgeStyle === 'tinted' ? '1' : '0');
    }

    function sync() {
      if (!targetDoc || isStopped()) return false;
      const panel = findAppearancePanel(targetDoc);
      if (!panel) return false;
      const sec = ensureDom();
      if (!sec) return false;
      cleanupStaleSections(sec);
      const container = findAnchorContainer(panel);
      if (container && sec.parentElement !== container) {
        container.appendChild(sec);
      }
      renderState();
      return Boolean(sec.isConnected);
    }

    function destroy() {
      secEl?.remove?.();
      cleanupStaleSections(null);
      secEl = null;
      headBtn = null;
      bodyEl = null;
      summaryEl = null;
      profLblEl = null;
      profSwitchEl = null;
      fuLblEl = null;
      fuSwitchEl = null;
      voLblEl = null;
      voSwitchEl = null;
      voiceStyleRowEl = null;
      voiceStyleLblEl = null;
      voiceOrbModeBtnEl = null;
      voiceOrbModeLblEl = null;
      voiceAmbientModeBtnEl = null;
      voiceAmbientModeLblEl = null;
      pillCompLblEl = null;
      pillCompSwitchEl = null;
      bubbleLblEl = null;
      bubbleSwitchEl = null;
      bubblePanelEl = null;
      bubbleTabLightBtn = null;
      bubbleTabLightLbl = null;
      bubbleTabDarkBtn = null;
      bubbleTabDarkLbl = null;
      bubbleAccentBtn = null;
      bubbleAccentLbl = null;
      bubbleSwatchBtns = [];
      bubbleCustomLabel = null;
      bubbleCustomDot = null;
      bubbleCustomLbl = null;
      bubbleColorInput = null;
      bubbleStrengthLblEl = null;
      bubbleStrengthInput = null;
      bubbleStrengthValEl = null;
      bubbleShapeLblEl = null;
      bubbleShapeDefaultBtn = null;
      bubbleShapeDefaultLbl = null;
      bubbleShapePillBtn = null;
      bubbleShapePillLbl = null;
      bubblePreviewStageEl = null;
      bubblePreviewEl = null;
      badgeRowEl = null;
      badgeLblEl = null;
      pearlBtnEl = null;
      pearlLblEl = null;
      tintedBtnEl = null;
      tintedLblEl = null;
    }

    return { sync, destroy };
  }

  G.__agCompanionSettingsPanel = { createSettingsPanelController, findAppearancePanel };

  applyRootBadgeAttr();
  ensureSharedStyleElement();

  const controller = cardMod.createProfileCardController({
    doc,
    win: G,
    isDestroyed: isStopped,
    getEnabled: () => companionPrefs.enableProfileCard !== false,
    getStore: () => ensureHostRefs().store,
    getService: () => ensureHostRefs().svc,
    getAuthService: () => ensureHostRefs().authSvc,
    hasRunningTurn: () => runningIds.size > 0,
    getCssText: () => String(bootCfg.cssText || ''),
    rpcCall,
    initialHostState: bootCfg.initialState || {},
  });

  const followupCtl = fuMod?.createFollowupController
    ? fuMod.createFollowupController({
        doc,
        win: G,
        isDestroyed: isStopped,
        getEnabled: () => companionPrefs.enableFollowup !== false,
        getStore: () => ensureHostRefs().store,
        getLang: () =>
          G.__agCompanionI18n?.resolveLanguage?.(bootCfg.initialState?.settings?.language, doc, G) || 'zh-CN',
        rpcCall,
        initialFollowups: bootCfg.initialState?.followups || null,
        showSidebarWidget: bootCfg.initialState?.settings?.showSidebarWidget,
      })
    : null;

  const voiceOrbCtl = voiceMod?.createVoiceOrbController
    ? voiceMod.createVoiceOrbController({
        doc,
        win: G,
        isDestroyed: isStopped,
        getEnabled: () => companionPrefs.enableVoiceOrb !== false,
        getVisualMode: () => (companionPrefs.voiceVisualMode === 'ambient' ? 'ambient' : 'orb'),
        getLang: () =>
          G.__agCompanionI18n?.resolveLanguage?.(bootCfg.initialState?.settings?.language, doc, G) || 'zh-CN',
        hasRunningTurn: () => runningIds.size > 0,
      })
    : null;

  const pillComposerCtl = pillMod?.createPillComposerController
    ? pillMod.createPillComposerController({
        doc,
        win: G,
        isDestroyed: isStopped,
        getEnabled: () => companionPrefs.enablePillComposer === true,
      })
    : null;

  const userBubbleCtl = bubbleMod?.createUserBubbleController
    ? bubbleMod.createUserBubbleController({
        doc,
        isDestroyed: isStopped,
        getPrefs: () => companionPrefs,
      })
    : null;

  let settingsPanelCtl = null;
  let bubbleRpcTimer = 0;
  let pendingRpcPatch = {};

  function applySettingsResponse(res) {
    if (isStopped() || !res?.settings || typeof res.settings !== 'object') return;
    const bDef = bubbleMod?.DEFAULT_BUBBLE_PREFS || FALLBACK_BUBBLE_DEFAULTS;
    const merged = { ...companionPrefs };
    let changed = false;
    for (const k of ['enableProfileCard', 'enableFollowup', 'enableVoiceOrb', 'enablePillComposer', 'enableUserBubble']) {
      if (typeof res.settings[k] === 'boolean' && res.settings[k] !== merged[k]) {
        merged[k] = res.settings[k];
        changed = true;
      }
    }
    if (
      (res.settings.voiceVisualMode === 'orb' || res.settings.voiceVisualMode === 'ambient') &&
      res.settings.voiceVisualMode !== merged.voiceVisualMode
    ) {
      merged.voiceVisualMode = res.settings.voiceVisualMode;
      changed = true;
    }
    if (
      (res.settings.tierBadgeStyle === 'pearl' || res.settings.tierBadgeStyle === 'tinted') &&
      res.settings.tierBadgeStyle !== merged.tierBadgeStyle
    ) {
      merged.tierBadgeStyle = res.settings.tierBadgeStyle;
      changed = true;
    }
    if (typeof res.settings.userBubbleShape === 'string') {
      const val = normBubbleShape(res.settings.userBubbleShape, merged.userBubbleShape || bDef.userBubbleShape);
      if (val !== merged.userBubbleShape) {
        merged.userBubbleShape = val;
        changed = true;
      }
    }
    for (const [k, def] of [
      ['userBubbleLightPreset', bDef.userBubbleLightPreset],
      ['userBubbleDarkPreset', bDef.userBubbleDarkPreset],
    ]) {
      if (typeof res.settings[k] === 'string') {
        const val = normBubblePreset(res.settings[k], merged[k] || def);
        if (val !== merged[k]) {
          merged[k] = val;
          changed = true;
        }
      }
    }
    for (const [k, def] of [
      ['userBubbleLightColor', bDef.userBubbleLightColor],
      ['userBubbleDarkColor', bDef.userBubbleDarkColor],
    ]) {
      if (typeof res.settings[k] === 'string') {
        const val = normBubbleHex(res.settings[k], merged[k] || def);
        if (val !== merged[k]) {
          merged[k] = val;
          changed = true;
        }
      }
    }
    for (const [k, def] of [
      ['userBubbleLightStrength', bDef.userBubbleLightStrength],
      ['userBubbleDarkStrength', bDef.userBubbleDarkStrength],
    ]) {
      if (res.settings[k] !== undefined) {
        const val = normBubbleStrength(res.settings[k], merged[k] || def);
        if (val !== merged[k]) {
          merged[k] = val;
          changed = true;
        }
      }
    }
    if (changed) {
      companionPrefs = merged;
      writeStorageStr(PREFS_STORAGE_KEY, JSON.stringify(merged));
      applyRootBadgeAttr();
      controller.sync();
      followupCtl?.sync?.();
      voiceOrbCtl?.sync?.();
      pillComposerCtl?.sync?.();
      userBubbleCtl?.sync?.();
      settingsPanelCtl?.sync?.();
    }
  }

  function flushPrefsRpc() {
    if (isStopped()) return;
    const outPatch = pendingRpcPatch;
    pendingRpcPatch = {};
    if (!outPatch || Object.keys(outPatch).length === 0) return;
    void Promise.resolve(rpcCall('settings.update', { patch: outPatch })).then(applySettingsResponse);
  }

  function updatePrefs(patch = {}, opts = {}) {
    if (isStopped() || !patch || typeof patch !== 'object') return companionPrefs;
    const next = { ...companionPrefs };
    const rpcDelta = {};
    for (const k of ['enableProfileCard', 'enableFollowup', 'enableVoiceOrb', 'enablePillComposer', 'enableUserBubble']) {
      if (typeof patch[k] === 'boolean') {
        next[k] = patch[k];
        rpcDelta[k] = patch[k];
      }
    }
    if (patch.voiceVisualMode === 'orb' || patch.voiceVisualMode === 'ambient') {
      next.voiceVisualMode = patch.voiceVisualMode;
      rpcDelta.voiceVisualMode = patch.voiceVisualMode;
    }
    if (patch.tierBadgeStyle === 'pearl' || patch.tierBadgeStyle === 'tinted') {
      next.tierBadgeStyle = patch.tierBadgeStyle;
      rpcDelta.tierBadgeStyle = patch.tierBadgeStyle;
    }
    if (typeof patch.userBubbleShape === 'string') {
      const val = normBubbleShape(patch.userBubbleShape, next.userBubbleShape);
      next.userBubbleShape = val;
      rpcDelta.userBubbleShape = val;
    }
    for (const k of ['userBubbleLightPreset', 'userBubbleDarkPreset']) {
      if (typeof patch[k] === 'string') {
        const val = normBubblePreset(patch[k], next[k]);
        next[k] = val;
        rpcDelta[k] = val;
      }
    }
    for (const k of ['userBubbleLightColor', 'userBubbleDarkColor']) {
      if (typeof patch[k] === 'string') {
        const val = normBubbleHex(patch[k], next[k]);
        next[k] = val;
        rpcDelta[k] = val;
      }
    }
    for (const k of ['userBubbleLightStrength', 'userBubbleDarkStrength']) {
      if (patch[k] !== undefined) {
        const val = normBubbleStrength(patch[k], next[k]);
        next[k] = val;
        rpcDelta[k] = val;
      }
    }
    companionPrefs = next;
    writeStorageStr(PREFS_STORAGE_KEY, JSON.stringify(next));
    applyRootBadgeAttr();
    ensureSharedStyleElement();
    controller.sync();
    followupCtl?.sync?.();
    voiceOrbCtl?.sync?.();
    pillComposerCtl?.sync?.();
    userBubbleCtl?.sync?.();
    settingsPanelCtl?.sync?.();
    Object.assign(pendingRpcPatch, rpcDelta);
    if (opts && opts.deferRpc) {
      clearTimeout(bubbleRpcTimer);
      bubbleRpcTimer = setTimeout(() => {
        bubbleRpcTimer = 0;
        flushPrefsRpc();
      }, 140);
    } else {
      clearTimeout(bubbleRpcTimer);
      bubbleRpcTimer = 0;
      flushPrefsRpc();
    }
    return companionPrefs;
  }

  settingsPanelCtl = createSettingsPanelController({
    doc,
    getPrefs: () => companionPrefs,
    onUpdate: updatePrefs,
    getLang: () =>
      G.__agCompanionI18n?.resolveLanguage?.(bootCfg.initialState?.settings?.language, doc, G) || 'zh-CN',
    isDestroyed: isStopped,
    version: bootCfg.version || '0.1.0',
  });

  const TERMINAL_REASONS = new Set([1, 2, 3, 6, 11]);

  function isSummaryRunning(entry) {
    const sum = entry?.summary || entry;
    if (!sum || typeof sum !== 'object' || sum.killed) return false;
    const st = Number(sum.status);
    if (st === 2 || st === 4) return true;
    if (st === 1) {
      const reason = Number(sum.terminationReason ?? sum.executorMetadata?.terminationReason);
      if (TERMINAL_REASONS.has(reason)) return false;
      return Boolean(
        sum.notFullyIdle ||
          sum.hasRunningSubagents ||
          (Array.isArray(sum.activeSubagents) && sum.activeSubagents.length > 0),
      );
    }
    return Boolean(
      sum.hasActivity ||
        sum.hasRunningSubagents ||
        (Array.isArray(sum.activeSubagents) && sum.activeSubagents.length > 0),
    );
  }

  function isActiveAgentRunning(targetDoc) {
    try {
      if (!targetDoc) return null;
      const sel = '[aria-label="Message input"],[data-agy-original-aria-label="Message input"]';
      const inputs =
        typeof targetDoc.querySelectorAll === 'function'
          ? targetDoc.querySelectorAll(sel)
          : targetDoc.querySelector?.(sel)
            ? [targetDoc.querySelector(sel)]
            : [];
      for (let i = 0; i < inputs.length; i++) {
        const el = inputs[i];
        if (!el) continue;
        let fk = '';
        try {
          fk = Object.keys(el).find((k) => k.startsWith('__reactFiber$')) || '';
        } catch {}
        for (let node = fk ? el[fk] : null; node; node = node.return) {
          const st = node.memoizedProps?.value?.cascadeContext?.state?.agentStateProvider?.getState?.();
          if (st && typeof st === 'object' && st.conversationId) {
            return {
              conversationId: String(st.conversationId),
              running: isSummaryRunning(st),
            };
          }
        }
      }
    } catch {}
    return null;
  }

  function collectRunningIds(state) {
    const summaries = state?.trajectorySummaries?.summaries ?? state?.cascadeTrajectorySummaries ?? null;
    const ids = new Set();
    if (summaries && typeof summaries === 'object') {
      for (const [cid, entry] of Object.entries(summaries)) {
        if (isSummaryRunning(entry)) ids.add(cid);
      }
    }
    const active = isActiveAgentRunning(doc);
    if (active?.running && active.conversationId) {
      ids.add(active.conversationId);
    }
    return ids;
  }

  let runningIds = new Set();
  let hasSeededRunning = false;
  let pendingTurnRefresh = false;

  let observedSidebar = null;
  let sidebarResizeObs = null;

  function detectSidebarCollapsed() {
    const btn = doc.querySelector('[data-testid="settings-button"]');
    const sidebar = btn?.closest?.('aside, nav, [data-testid*="sidebar"]');
    if (!sidebar) return;
    if (sidebar !== observedSidebar && typeof G.ResizeObserver === 'function') {
      sidebarResizeObs?.disconnect?.();
      observedSidebar = sidebar;
      sidebarResizeObs = new G.ResizeObserver(() => {
        if (isStopped()) {
          if (!destroyed) dispose();
          return;
        }
        detectSidebarCollapsed();
      });
      sidebarResizeObs.observe(sidebar);
    }
    const width = sidebar.getBoundingClientRect?.().width || 0;
    if (width > 0 && width < 88) {
      doc.documentElement.setAttribute('data-ag-cmp-sidebar-collapsed', '1');
    } else {
      doc.documentElement.removeAttribute('data-ag-cmp-sidebar-collapsed');
    }
  }

  function triggerTurnFinished(deferIfHidden) {
    if (isStopped()) return;
    if (deferIfHidden) {
      pendingTurnRefresh = true;
    } else {
      pendingTurnRefresh = false;
      controller.onTurnFinished();
    }
  }

  function notifyTurnFinished(_payload = {}) {
    if (isStopped()) return;
    // Official Stop hook fires reliably when an agent execution loop ends, even while unfocused.
    triggerTurnFinished(false);
  }

  function checkRunningTransition() {
    if (isStopped()) return;
    const st = cachedStore?.getState?.();
    if (st) {
      const nextRunning = collectRunningIds(st);
      if (hasSeededRunning) {
        for (const id of runningIds) {
          if (!nextRunning.has(id)) {
            triggerTurnFinished(doc.hidden);
            break;
          }
        }
      }
      runningIds = nextRunning;
      hasSeededRunning = true;
      return;
    }
    const active = isActiveAgentRunning(doc);
    if (!active) return;
    const nextRunning = active.running && active.conversationId ? new Set([active.conversationId]) : new Set();
    if (hasSeededRunning) {
      for (const id of runningIds) {
        if (!nextRunning.has(id)) {
          triggerTurnFinished(doc.hidden);
          break;
        }
      }
    }
    runningIds = nextRunning;
    hasSeededRunning = true;
  }

  function handleStoreChange() {
    if (isStopped()) {
      if (!destroyed) dispose();
      return;
    }
    checkRunningTransition();
    scheduleSync();
  }

  function attachStoreListener() {
    if (storeUnsub || isStopped()) return;
    const { store } = ensureHostRefs();
    if (store && typeof store.subscribe === 'function') {
      storeUnsub = store.subscribe(handleStoreChange);
      if (!hasSeededRunning) {
        const initState = store.getState?.();
        if (initState) {
          runningIds = collectRunningIds(initState);
          hasSeededRunning = true;
        }
      }
    }
  }

  let syncTimer = 0;
  function scheduleSync() {
    if (isStopped() || syncTimer) return;
    syncTimer = setTimeout(() => {
      syncTimer = 0;
      if (isStopped()) {
        if (!destroyed) dispose();
        return;
      }
      attachStoreListener();
      checkRunningTransition();
      detectSidebarCollapsed();
      applyRootBadgeAttr();
      ensureSharedStyleElement();
      controller.sync();
      followupCtl?.sync?.();
      voiceOrbCtl?.sync?.();
      pillComposerCtl?.sync?.();
      userBubbleCtl?.sync?.();
      settingsPanelCtl?.sync?.();
    }, 64);
  }

  const SELF_IGNORE_SELECTOR =
    '.ag-cmp-profile-card, .ag-cmp-popover, .ag-cmp-acct-pop, .ag-cmp-nav-item, .ag-cmp-page, .ag-cmp-fu-root, .ag-cmp-fu-toast, .ag-cmp-fu-turn-btn, .ag-cmp-set-sec, .ag-cmp-voice-root, .ag-cmp-voice-pill, .ag-cmp-voice-orb-btn';

  function mutationAffectsVoiceOrb(m) {
    if (!voiceOrbCtl || companionPrefs.enableVoiceOrb === false) return false;
    if (voiceOrbCtl.isCallActive?.()) {
      if (m.type === 'childList') {
        for (let i = 0; i < (m.addedNodes?.length || 0); i++) {
          const n = m.addedNodes[i];
          if (n?.nodeType === 1 && !n.closest?.(SELF_IGNORE_SELECTOR)) return true;
        }
        for (let i = 0; i < (m.removedNodes?.length || 0); i++) {
          if (m.removedNodes[i]?.nodeType === 1) return true;
        }
      } else if (m.type === 'attributes') {
        if (m.target?.nodeType === 1 && !m.target.closest?.(SELF_IGNORE_SELECTOR)) return true;
      }
      return false;
    }
    if (m.type === 'childList') {
      for (let i = 0; i < (m.addedNodes?.length || 0); i++) {
        const n = m.addedNodes[i];
        if (!n || n.nodeType !== 1 || n.closest?.(SELF_IGNORE_SELECTOR)) continue;
        if (
          n.tagName === 'BUTTON' ||
          n.getAttribute?.('role') === 'button' ||
          n.querySelector?.('button, [role="button"]')
        ) {
          return true;
        }
      }
    } else if (m.type === 'attributes' && m.attributeName === 'hidden') {
      const n = m.target;
      if (
        n?.nodeType === 1 &&
        !n.closest?.(SELF_IGNORE_SELECTOR) &&
        (n.tagName === 'BUTTON' || n.querySelector?.('button, [role="button"]'))
      ) {
        return true;
      }
    }
    return false;
  }

  const mutObserver =
    typeof G.MutationObserver === 'function'
      ? new G.MutationObserver((mutations) => {
          if (isStopped()) {
            if (!destroyed) dispose();
            return;
          }
          let touchVoiceSync = false;
          let touchGeneral = false;
          for (const m of mutations) {
            if (m.type === 'attributes' && m.target === doc.documentElement) {
              if (m.attributeName === 'data-agy-account-switcher') {
                touchGeneral = true;
              }
              continue;
            }
            const t = m.target;
            if (t?.closest?.(SELF_IGNORE_SELECTOR)) continue;
            touchGeneral = true;
            if (!touchVoiceSync && mutationAffectsVoiceOrb(m)) {
              touchVoiceSync = true;
            }
          }
          if (touchVoiceSync) {
            try {
              voiceOrbCtl?.sync?.();
            } catch {}
          }
          if (touchGeneral) scheduleSync();
        })
      : null;

  const onVisibility = () => {
    if (isStopped()) {
      if (!destroyed) dispose();
      return;
    }
    if (doc.hidden) return;
    if (pendingTurnRefresh) {
      pendingTurnRefresh = false;
      controller.onTurnFinished();
    }
    scheduleSync();
  };

  const onResize = () => {
    if (isStopped()) {
      if (!destroyed) dispose();
      return;
    }
    detectSidebarCollapsed();
    voiceOrbCtl?.sync?.();
    pillComposerCtl?.sync?.();
  };

  function dispose() {
    if (destroyed) return;
    destroyed = true;
    const isCurrentOwner = G.__agCompanionBootSeq === bootToken;
    clearTimeout(syncTimer);
    syncTimer = 0;
    clearTimeout(bubbleRpcTimer);
    bubbleRpcTimer = 0;
    pendingRpcPatch = {};
    try {
      mutObserver?.disconnect();
    } catch {}
    try {
      sidebarResizeObs?.disconnect();
    } catch {}
    observedSidebar = null;
    try {
      storeUnsub?.();
    } catch {}
    storeUnsub = null;
    runningIds = new Set();
    hasSeededRunning = false;
    pendingTurnRefresh = false;
    doc.removeEventListener('visibilitychange', onVisibility);
    G.removeEventListener?.('resize', onResize);
    for (const p of pendingRpc.values()) {
      clearTimeout(p.timer);
      p.resolve(null);
    }
    pendingRpc.clear();
    if (isCurrentOwner) {
      try {
        settingsPanelCtl?.destroy?.();
      } catch {}
      try {
        followupCtl?.destroy?.();
      } catch {}
      try {
        voiceOrbCtl?.destroy?.();
      } catch {}
      try {
        pillComposerCtl?.destroy?.();
      } catch {}
      try {
        userBubbleCtl?.destroy?.();
      } catch {}
      try {
        controller.destroy();
      } catch {}
      try {
        doc.documentElement?.removeAttribute?.(BADGE_ATTR);
      } catch {}
      try {
        doc.getElementById?.(STYLE_ID)?.remove?.();
      } catch {}
      if (G.__agCompanion?.dispose === dispose) {
        delete G.__agCompanion;
      }
    }
  }

  G.__agCompanion = {
    version: String(bootCfg.version || '0.1.0'),
    hash: String(bootCfg.hash || ''),
    dispose,
    sync: () => {
      if (isStopped()) return;
      applyRootBadgeAttr();
      ensureSharedStyleElement();
      controller.sync();
      followupCtl?.sync?.();
      voiceOrbCtl?.sync?.();
      pillComposerCtl?.sync?.();
      userBubbleCtl?.sync?.();
      settingsPanelCtl?.sync?.();
    },
    getPrefs: () => ({ ...companionPrefs }),
    updatePrefs,
    refresh: () => controller.refreshQuota(true),
    openCalibration: () => controller.openCalibration(),
    openAccounts: () => controller.openAccountSwitcher?.(),
    openFollowups: () => followupCtl?.openPage?.(),
    applyFollowups: (next) => followupCtl?.applyFollowups?.(next),
    notifyTurnFinished: (payload) => notifyTurnFinished(payload),
    previewVoiceOrb: (mode) => voiceOrbCtl?.setPreviewMode?.(mode),
    followups: () => followupCtl?.getDebugState?.() || null,
    getDebugState: () => ({
      prefs: { ...companionPrefs },
      profile: controller.getDebugState(),
      followups: followupCtl?.getDebugState?.() || null,
      voiceOrb: voiceOrbCtl?.getDebugState?.() || null,
      pillComposer: pillComposerCtl?.getDebugState?.() || null,
      userBubble: userBubbleCtl?.getDebugState?.() || null,
    }),
    _testHelpers: {
      isSummaryRunning,
      collectRunningIds,
      findAppearancePanel,
    },
  };

  try {
    mutObserver?.observe(doc.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-agy-account-switcher', 'data-testid', 'hidden'],
    });
    doc.addEventListener('visibilitychange', onVisibility);
    G.addEventListener?.('resize', onResize);
    attachStoreListener();
    detectSidebarCollapsed();
    controller.sync();
    followupCtl?.sync?.();
    voiceOrbCtl?.sync?.();
    pillComposerCtl?.sync?.();
    userBubbleCtl?.sync?.();
    settingsPanelCtl?.sync?.();
  } catch (err) {
    try {
      dispose();
    } catch {}
    throw err;
  }
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this);
