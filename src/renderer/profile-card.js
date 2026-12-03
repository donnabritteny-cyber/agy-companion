(function (root) {
  'use strict';
  const G = root || (typeof globalThis !== 'undefined' ? globalThis : window);
  if (!G) return;

  const STYLE_ID = 'ag-cmp-profile-card-css';
  const CARD_ATTR = 'data-ag-cmp-profile-card';
  const CARD_CLASS = 'ag-cmp-profile-card';
  const CARD_TESTID = 'ag-cmp-sidebar-profile-card';
  const QUOTA_TESTID = 'ag-cmp-dual-arc-ring';
  const POPOVER_CLASS = 'ag-cmp-popover';
  const POPOVER_TESTID = 'ag-cmp-quota-popover';
  const ACCT_POPOVER_CLASS = 'ag-cmp-acct-pop';
  const ACCT_POPOVER_TESTID = 'ag-cmp-account-popover';
  const SETTINGS_BTN_SEL = '[data-testid="settings-button"]';
  const POWERTOOLS_SWITCHER_ATTR = 'data-agy-account-switcher';
  const POWERTOOLS_TRIGGER_SEL = '[data-testid="agy-account-switcher-trigger"]';
  const LEGACY_PRISM_CARD_SEL = '[data-testid="ag-prism-sidebar-profile-card"]';

  const TOP_ARC_LEN = 19.27;
  const BOT_ARC_LEN = 27.62;
  const TURN_REFRESH_DELAY_MS = 1200;
  const TURN_SETTLE_DELAY_MS = 3500;
  const FORCE_MIN_GAP_MS = 2500;
  const HOVER_STALE_MS = 2500;
  const POPOVER_LEAVE_DELAY_MS = 260;

  const NO_TR_ATTRS = [
    ['translate', 'no'],
    ['data-no-translate', 'true'],
    ['data-ag-localization-skip', 'true'],
    ['data-agy-no-translate', 'true'],
    ['data-antigravity-zh-skip', '1'],
    ['data-ag-no-i18n', ''],
    ['data-ag-owned', '1'],
  ];

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const TOP_ARC_D = 'M 4.03 7.40 A 9.2 9.2 0 0 1 19.97 7.40';
  const BOT_ARC_D = 'M 2.82 12.64 A 9.2 9.2 0 0 0 21.18 12.64';
  const STAR_D =
    'M 12 7.8 C 12.25 10.35 13.65 11.75 16.2 12 C 13.65 12.25 12.25 13.65 12 16.2 C 11.75 13.65 10.35 12.25 7.8 12 C 10.35 11.75 11.75 10.35 12 7.8 Z';
  const POP_STAR_D =
    'M 12 3.2 C 12.6 8.2 15.8 11.4 20.8 12 C 15.8 12.6 12.6 15.8 12 20.8 C 11.4 15.8 8.2 12.6 3.2 12 C 8.2 11.4 11.4 8.2 12 3.2 Z';
  const GEAR_PATH_D =
    'M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z';

  function getI18n() {
    return G.__agCompanionI18n || (typeof require === 'function' ? require('./i18n.js') : null);
  }

  function createSvgEl(doc, tag, attrs) {
    const el = typeof doc.createElementNS === 'function' ? doc.createElementNS(SVG_NS, tag) : doc.createElement(tag);
    if (attrs) {
      for (const k of Object.keys(attrs)) {
        el.setAttribute(k, String(attrs[k]));
      }
    }
    return el;
  }

  function markNoTr(el) {
    if (el && typeof el.setAttribute === 'function') {
      for (let i = 0; i < NO_TR_ATTRS.length; i++) {
        el.setAttribute(NO_TR_ATTRS[i][0], NO_TR_ATTRS[i][1]);
      }
    }
    return el;
  }

  function sanitizeAvatarUrl(raw) {
    const val = String(raw || '').trim();
    if (!val) return '';
    if (/^https?:\/\//i.test(val) || /^data:image\/[a-z0-9.+-]+;base64,/i.test(val)) return val;
    return '';
  }

  function parseSubscriptionTier(userTier) {
    const rawName = String(userTier?.name || '').trim();
    const rawId = String(userTier?.id || '').trim();
    const combined = `${rawName} ${rawId}`.trim();
    if (!combined) return { label: '', family: 'none' };
    if (/ultra/i.test(combined)) return { label: 'Ultra', family: 'ultra' };
    if (/\bpro\b|g1-pro/i.test(combined)) return { label: 'Pro', family: 'pro' };
    if (/plus/i.test(combined)) return { label: 'Plus', family: 'plus' };
    if (/team|business|enterprise|cloud|团队|團隊/i.test(combined)) return { label: 'Team', family: 'team' };
    if (/free/i.test(combined)) return { label: 'Free', family: 'free' };
    const cleaned = rawName.replace(/^(?:Google\s+AI|Google\s+One)\s+/i, '').trim();
    if (cleaned) return { label: cleaned, family: 'custom' };
    return { label: rawId, family: 'custom' };
  }

  function getInitial(name, email) {
    const src = String(name || email || '').trim();
    if (!src) return 'U';
    const first = Array.from(src)[0];
    return first ? first.toUpperCase() : 'U';
  }

  function toResetMs(ts) {
    if (ts == null) return null;
    if (typeof ts === 'number') return Number.isFinite(ts) ? ts : null;
    if (typeof ts === 'string') {
      const parsed = Date.parse(ts);
      return Number.isFinite(parsed) ? parsed : null;
    }
    if (typeof ts === 'object' && ts.seconds != null) {
      const sec = Number(ts.seconds);
      if (!Number.isFinite(sec)) return null;
      const nanos = Number(ts.nanos) || 0;
      return sec * 1000 + Math.floor(nanos / 1e6);
    }
    return null;
  }

  function extractGeminiQuota(reply) {
    const groups = reply?.response?.groups || reply?.groups || [];
    if (!Array.isArray(groups) || groups.length === 0) {
      return { available: false, fiveHour: null, weekly: null };
    }
    const valid = groups.filter((g) => g && typeof g === 'object');
    const groupText = (g) => {
      const dn = String(g.displayName || '').trim();
      const bids = (Array.isArray(g.buckets) ? g.buckets : []).map((b) => String(b?.bucketId || '')).join(' ');
      return `${dn} ${bids}`;
    };
    const geminiGroup =
      valid.find((g) => {
        const txt = groupText(g);
        return /gemini/i.test(txt) && !/claude|gpt|\b3p\b|argon/i.test(txt);
      }) || valid.find((g) => /gemini/i.test(groupText(g)));

    if (!geminiGroup || !Array.isArray(geminiGroup.buckets)) {
      return { available: false, fiveHour: null, weekly: null };
    }

    let fiveHour = null;
    let weekly = null;
    for (let i = 0; i < geminiGroup.buckets.length; i++) {
      const b = geminiGroup.buckets[i];
      if (!b || b.disabled === true) continue;
      const rawFrac = b.remaining?.case === 'remainingFraction' ? b.remaining.value : b.remainingFraction;
      const fraction =
        typeof rawFrac === 'number' && Number.isFinite(rawFrac) ? Math.max(0, Math.min(1, rawFrac)) : null;
      const rawResetMs = toResetMs(b.resetTime) ?? toResetMs(b.resetTimeMs);
      const resetTimeMs = fraction !== null && fraction >= 1 && !b.description ? null : rawResetMs;
      const isWeekly = b.window === 'weekly' || /weekly|7d|week/i.test(String(b.bucketId || ''));
      const entry = { fraction, resetTimeMs };
      if (isWeekly) {
        if (!weekly) weekly = entry;
      } else if (!fiveHour) {
        fiveHour = entry;
      }
    }
    return { available: Boolean(fiveHour || weekly), fiveHour, weekly };
  }

  /**
   * Extract normalized Gemini and Claude/GPT quota groups from retrieveUserQuotaSummary response.
   */
  function extractAllQuotaGroups(reply) {
    const groups = reply?.response?.groups || reply?.groups || [];
    if (!Array.isArray(groups)) return [];
    return groups
      .filter((g) => g && typeof g === 'object' && typeof g.displayName === 'string')
      .map((g) => ({
        displayName: String(g.displayName || '').trim(),
        buckets: (Array.isArray(g.buckets) ? g.buckets : [])
          .filter((b) => b && b.disabled !== true)
          .map((b) => {
            const rawFrac = b.remaining?.case === 'remainingFraction' ? b.remaining.value : b.remainingFraction;
            const remainingFraction =
              typeof rawFrac === 'number' && Number.isFinite(rawFrac) ? Math.max(0, Math.min(1, rawFrac)) : null;
            const rawResetMs = toResetMs(b.resetTime) ?? toResetMs(b.resetTimeMs);
            const resetTimeMs = remainingFraction !== null && remainingFraction >= 1 && !b.description ? null : rawResetMs;
            const window = b.window === 'weekly' || /weekly|7d|week/i.test(String(b.bucketId || '')) ? 'weekly' : '5h';
            return {
              bucketId: String(b.bucketId || ''),
              window,
              remainingFraction,
              resetTimeMs,
            };
          }),
      }));
  }

  function resolveGroupBucketFraction(group, windowKey, now, { isActive = false, syncedAtMs = null } = {}) {
    if (!group || !Array.isArray(group.buckets)) return null;
    const match =
      group.buckets.find((b) => b && b.window === windowKey) ||
      (windowKey === '5h' ? group.buckets[0] : null);
    if (!match) return null;
    const rawFrac =
      typeof match.remainingFraction === 'number' && Number.isFinite(match.remainingFraction)
        ? Math.max(0, Math.min(1, match.remainingFraction))
        : null;
    if (rawFrac === null) return null;
    const resetMs = Number.isFinite(match.resetTimeMs) ? match.resetTimeMs : null;
    const snapshotAfterReset = syncedAtMs != null && resetMs != null && syncedAtMs >= resetMs;
    const isRecovered = Boolean(!isActive && !snapshotAfterReset && resetMs != null && now >= resetMs && rawFrac < 1);
    return {
      fraction: isRecovered ? 1 : rawFrac,
      resetTimeMs: isRecovered ? null : resetMs,
    };
  }

  /**
   * Resolve Gemini & Claude/GPT bucket pair for either 5h or weekly window on a stored account.
   */
  function resolveAccountQuotaPair(groups = [], windowKey = '5h', now = Date.now(), opts = {}) {
    const valid = Array.isArray(groups) ? groups.filter((g) => g && typeof g === 'object') : [];
    const groupText = (g) => {
      const dn = String(g.displayName || '').trim();
      const bids = (Array.isArray(g.buckets) ? g.buckets : []).map((b) => String(b?.bucketId || '')).join(' ');
      return `${dn} ${bids}`;
    };
    const geminiGroup =
      valid.find((g) => {
        const txt = groupText(g);
        return /gemini/i.test(txt) && !/claude|gpt|\b3p\b|argon/i.test(txt);
      }) || valid.find((g) => /gemini/i.test(groupText(g))) || null;
    const claudeGroup = valid.find((g) => /claude|gpt|\b3p\b/i.test(groupText(g))) || null;

    return {
      gemini: resolveGroupBucketFraction(geminiGroup, windowKey, now, opts),
      claude: resolveGroupBucketFraction(claudeGroup, windowKey, now, opts),
    };
  }

  function quotaTone(fraction) {
    if (typeof fraction !== 'number' || !Number.isFinite(fraction)) return 'normal';
    if (fraction < 0.05) return 'crit';
    if (fraction < 0.15) return 'warn';
    return 'normal';
  }

  function formatUsd(val) {
    const n = Number(val);
    if (!Number.isFinite(n)) return '$0.00';
    return `$${n.toFixed(2)}`;
  }

  function resolveGcpFlagFromStatus(userStatus, onboardingIsGcpTos = null) {
    if (typeof userStatus?.usesGcpTos === 'boolean') return userStatus.usesGcpTos;
    if (typeof userStatus?.isGcpTos === 'boolean') return userStatus.isGcpTos;
    if (typeof userStatus?.gcpTos === 'boolean') return userStatus.gcpTos;
    if (typeof onboardingIsGcpTos === 'boolean') return onboardingIsGcpTos;
    return false;
  }

  function resolveEffectiveMode(configuredMode, profileOrGcpFlag, onboardingIsGcpTos = null) {
    if (configuredMode === 'gcp') return 'gcp';
    if (configuredMode === 'subscription') return 'subscription';
    if (profileOrGcpFlag === true) return 'gcp';
    if (profileOrGcpFlag && typeof profileOrGcpFlag === 'object') {
      if (profileOrGcpFlag.usesGcpTos === true || profileOrGcpFlag.tier?.family === 'team') {
        return 'gcp';
      }
    }
    if (onboardingIsGcpTos === true) return 'gcp';
    return 'subscription';
  }

  function findHostHook(doc, matcher) {
    if (!doc || typeof doc.querySelector !== 'function') return null;
    const candidates = [
      doc.querySelector('[aria-label="Message input"],[data-agy-original-aria-label="Message input"]'),
      doc.querySelector('a[href="/customizations"]'),
      doc.querySelector(SETTINGS_BTN_SEL),
      doc.querySelector('[data-testid="new-conversation-button"]'),
      doc.querySelector('[data-testid="conversation-view"]'),
      doc.querySelector('#root')?.firstElementChild,
      doc.body?.firstElementChild,
    ];
    for (let i = 0; i < candidates.length; i++) {
      const el = candidates[i];
      if (!el) continue;
      let fiberKey = '';
      try {
        fiberKey = Object.keys(el).find((k) => k.startsWith('__reactFiber$')) || '';
      } catch {
        fiberKey = '';
      }
      for (let node = fiberKey ? el[fiberKey] : null; node; node = node.return) {
        const direct = matcher(node.memoizedProps) || matcher(node.memoizedProps?.value);
        if (direct) return direct;
        for (let d = node.dependencies?.firstContext; d; d = d.next) {
          const hit = matcher(d.memoizedValue);
          if (hit) return hit;
        }
      }
    }
    return null;
  }

  function findHostStore(doc) {
    return findHostHook(doc, (v) => (v && typeof v.store?.getState === 'function' ? v.store : null));
  }

  function findHostService(doc) {
    return findHostHook(doc, (v) => (v && typeof v.retrieveUserQuotaSummary === 'function' ? v : null));
  }

  function findHostAuthService(doc) {
    return findHostHook(doc, (v) =>
      v?.core?.authService && typeof v.core.authService.loginWithRedirect === 'function' ? v.core.authService : null,
    );
  }

  function readUserProfile(store, doc) {
    let resolvedStore = store;
    if (!resolvedStore || typeof resolvedStore.getState !== 'function') {
      resolvedStore = findHostStore(doc);
    }
    let userStatus = null;
    try {
      userStatus = resolvedStore?.getState?.()?.userStatus || null;
    } catch {
      userStatus = null;
    }
    if (!userStatus || typeof userStatus !== 'object') {
      return { name: '', email: '', avatarUrl: '', tier: { label: '', family: 'none' }, usesGcpTos: null };
    }
    const email = String(userStatus.email || '').trim();
    const rawName = String(userStatus.name || '').trim();
    const name = rawName || (email ? email.split('@')[0] : '');
    const avatarUrl = sanitizeAvatarUrl(userStatus.profilePictureUrl);
    const tier = parseSubscriptionTier(userStatus.userTier);
    const usesGcpTos =
      typeof userStatus.usesGcpTos === 'boolean'
        ? userStatus.usesGcpTos
        : typeof userStatus.isGcpTos === 'boolean'
          ? userStatus.isGcpTos
          : null;
    return { name, email, avatarUrl, tier, usesGcpTos };
  }

  function hasHostConflict(doc) {
    if (!doc) return false;
    const html = doc.documentElement;
    if (html?.hasAttribute?.(POWERTOOLS_SWITCHER_ATTR)) return true;
    if (doc.querySelector?.(POWERTOOLS_TRIGGER_SEL)) return true;
    if (doc.querySelector?.(LEGACY_PRISM_CARD_SEL)) return true;
    return false;
  }

  function resolveQuotaFocusZone(clientY, rect) {
    if (!rect || !Number.isFinite(rect.height) || rect.height <= 0) return 'top';
    const relY = (Number(clientY) - Number(rect.top || 0)) / rect.height;
    return relY <= 0.46 ? 'top' : 'bottom';
  }

  function buildQuotaSvg(doc) {
    const svg = createSvgEl(doc, 'svg', {
      class: 'ag-cmp-svg',
      viewBox: '1 1 22 22',
      width: '24',
      height: '24',
      'aria-hidden': 'true',
    });
    const topGroup = createSvgEl(doc, 'g', {
      class: 'ag-cmp-arc-group',
      'data-arc-group': 'top',
    });
    const t5 = createSvgEl(doc, 'path', {
      class: 'ag-cmp-track',
      d: TOP_ARC_D,
      fill: 'none',
      'stroke-width': '2.05',
      'stroke-linecap': 'round',
    });
    const f5 = createSvgEl(doc, 'path', {
      class: 'ag-cmp-fill',
      'data-arc': 'top',
      d: TOP_ARC_D,
      fill: 'none',
      'stroke-width': '2.05',
      'stroke-linecap': 'round',
      'stroke-dasharray': '0 30',
    });
    if (f5.style) f5.style.opacity = '0';
    topGroup.appendChild(t5);
    topGroup.appendChild(f5);

    const botGroup = createSvgEl(doc, 'g', {
      class: 'ag-cmp-arc-group',
      'data-arc-group': 'bottom',
    });
    const tw = createSvgEl(doc, 'path', {
      class: 'ag-cmp-track',
      d: BOT_ARC_D,
      fill: 'none',
      'stroke-width': '2.05',
      'stroke-linecap': 'round',
    });
    const fw = createSvgEl(doc, 'path', {
      class: 'ag-cmp-fill',
      'data-arc': 'bottom',
      d: BOT_ARC_D,
      fill: 'none',
      'stroke-width': '2.05',
      'stroke-linecap': 'round',
      'stroke-dasharray': '0 40',
    });
    if (fw.style) fw.style.opacity = '0';
    botGroup.appendChild(tw);
    botGroup.appendChild(fw);

    const star = createSvgEl(doc, 'path', { class: 'ag-cmp-star', d: STAR_D });
    svg.appendChild(topGroup);
    svg.appendChild(botGroup);
    svg.appendChild(star);
    return { svg, arcTop: f5, arcBot: fw };
  }

  function buildPopStarSvg(doc) {
    const svg = createSvgEl(doc, 'svg', {
      class: 'ag-cmp-pop-star',
      viewBox: '0 0 24 24',
      width: '13',
      height: '13',
      'aria-hidden': 'true',
    });
    svg.appendChild(createSvgEl(doc, 'path', { fill: 'currentColor', d: POP_STAR_D }));
    return svg;
  }

  function buildGearSvg(doc) {
    const svg = createSvgEl(doc, 'svg', {
      viewBox: '0 0 24 24',
      width: '13',
      height: '13',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '1.9',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true',
    });
    svg.appendChild(createSvgEl(doc, 'path', { d: GEAR_PATH_D }));
    svg.appendChild(createSvgEl(doc, 'circle', { cx: '12', cy: '12', r: '3' }));
    return svg;
  }

  function buildCheckSvg(doc) {
    const svg = createSvgEl(doc, 'svg', {
      viewBox: '0 0 24 24',
      width: '12',
      height: '12',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '2.6',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true',
    });
    svg.appendChild(createSvgEl(doc, 'polyline', { points: '20 6 9 17 4 12' }));
    return svg;
  }

  function buildPlusSvg(doc) {
    const svg = createSvgEl(doc, 'svg', {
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
    svg.appendChild(createSvgEl(doc, 'line', { x1: '12', y1: '5', x2: '12', y2: '19' }));
    svg.appendChild(createSvgEl(doc, 'line', { x1: '5', y1: '12', x2: '19', y2: '12' }));
    return svg;
  }

  function buildRefreshSvg(doc) {
    const svg = createSvgEl(doc, 'svg', {
      viewBox: '0 0 24 24',
      width: '13',
      height: '13',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '2',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true',
    });
    svg.appendChild(createSvgEl(doc, 'path', { d: 'M21 12a9 9 0 1 1-2.64-6.36' }));
    svg.appendChild(createSvgEl(doc, 'polyline', { points: '21 3 21 9 15 9' }));
    return svg;
  }

  function buildCloseSvg(doc) {
    const svg = createSvgEl(doc, 'svg', {
      viewBox: '0 0 24 24',
      width: '11',
      height: '11',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '2.2',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true',
    });
    svg.appendChild(createSvgEl(doc, 'line', { x1: '18', y1: '6', x2: '6', y2: '18' }));
    svg.appendChild(createSvgEl(doc, 'line', { x1: '6', y1: '6', x2: '18', y2: '18' }));
    return svg;
  }

  function createProfileCardController(opts = {}) {
    const doc = opts.doc || (typeof document !== 'undefined' ? document : null);
    const win = opts.win || (typeof window !== 'undefined' ? window : G);
    const isDestroyed = typeof opts.isDestroyed === 'function' ? opts.isDestroyed : () => false;
    const getEnabled = typeof opts.getEnabled === 'function' ? opts.getEnabled : () => true;
    const getStore = typeof opts.getStore === 'function' ? opts.getStore : () => null;
    const getService = typeof opts.getService === 'function' ? opts.getService : () => null;
    const getAuthService = typeof opts.getAuthService === 'function' ? opts.getAuthService : () => null;
    const hasRunningTurn = typeof opts.hasRunningTurn === 'function' ? opts.hasRunningTurn : () => false;
    const getCssText = typeof opts.getCssText === 'function' ? opts.getCssText : () => '';
    const rpcCall = typeof opts.rpcCall === 'function' ? opts.rpcCall : async () => null;
    const initialHostState = opts.initialHostState || {};

    let hostState = {
      settings: initialHostState.settings || {
        enabled: true,
        language: 'auto',
        mode: 'auto',
        pricingMode: 'standard',
        rateMultiplier: 1,
        includeCliUsage: true,
      },
      onboardingIsGcpTos:
        typeof initialHostState.onboardingIsGcpTos === 'boolean' ? initialHostState.onboardingIsGcpTos : null,
      gcpSnapshot: initialHostState.gcpSnapshot || null,
    };

    let accountsState = initialHostState.accounts || {
      activeId: '',
      accounts: [],
      vaultSupported: true,
    };

    let cardEl = null;
    let avatarBoxEl = null;
    let nameEl = null;
    let tierEl = null;
    let emailEl = null;
    let quotaEl = null;
    let arcTopEl = null;
    let arcBotEl = null;
    let popoverEl = null;
    let popBodyEl = null;
    let popTitleEl = null;
    let popGearEl = null;

    let acctPopoverEl = null;
    let acctBodyEl = null;
    let acctPopoverOpen = false;
    let acctWindow = '5h';
    let switchingInProgress = false;
    let addingInProgress = false;
    let addCancelled = false;
    let pendingConfirmAccountId = '';
    let pendingRemoveId = '';
    let acctBanner = null; // { tone: 'info' | 'warn' | 'error', text: string, showCancel?: boolean }
    let hideAcctFadeTimer = 0;
    let lastQuotaGroups = [];
    let initialSyncTriggeredForEmail = '';

    let popoverOpen = false;
    let calibrationOpen = false;
    let focusedArc = '';
    let lastSettingsBtn = null;
    let lastSig = '';
    let lastAvatarSig = '';
    let failedAvatarUrl = '';
    let savedCardTitle = '';
    let turnRefreshTimer = 0;
    let turnSettleTimer = 0;
    let deferredForceTimer = 0;
    let hidePopTimer = 0;
    let hideFadeTimer = 0;
    let inFlightPromise = null;
    let hostSyncPromise = null;
    let quotaReqSeq = 0;
    let lastForceAtMs = 0;
    let lastAccountKeySynced = '';
    let draftForm = null;

    let quotaState = {
      available: false,
      fiveHour: null,
      weekly: null,
      fetchedAtMs: 0,
      loading: false,
      error: false,
    };

    function getLang() {
      const i18n = getI18n();
      return i18n ? i18n.resolveLanguage(hostState.settings?.language, doc, win) : 'en';
    }

    function getText() {
      const i18n = getI18n();
      return i18n ? i18n.getLocale(getLang()) : {};
    }

    function clearTurnTimer() {
      if (turnRefreshTimer) {
        clearTimeout(turnRefreshTimer);
        turnRefreshTimer = 0;
      }
      if (turnSettleTimer) {
        clearTimeout(turnSettleTimer);
        turnSettleTimer = 0;
      }
    }

    function clearDeferredForceTimer() {
      if (deferredForceTimer) {
        clearTimeout(deferredForceTimer);
        deferredForceTimer = 0;
      }
    }

    function clearHidePopTimer() {
      if (hidePopTimer) {
        clearTimeout(hidePopTimer);
        hidePopTimer = 0;
      }
      if (hideFadeTimer) {
        clearTimeout(hideFadeTimer);
        hideFadeTimer = 0;
      }
    }

    function clearHideAcctTimer() {
      if (hideAcctFadeTimer) {
        clearTimeout(hideAcctFadeTimer);
        hideAcctFadeTimer = 0;
      }
    }

    function setAttrIfChanged(el, name, val) {
      if (el && el.getAttribute?.(name) !== val) el.setAttribute?.(name, val);
    }

    function ensureStyleElement() {
      if (!doc) return;
      let styleEl = doc.getElementById?.(STYLE_ID) || null;
      const css = getCssText();
      if (!styleEl && typeof doc.createElement === 'function') {
        styleEl = doc.createElement('style');
        styleEl.id = STYLE_ID;
        markNoTr(styleEl);
        styleEl.textContent = css;
        (doc.head || doc.documentElement)?.appendChild?.(styleEl);
      } else if (styleEl && css && styleEl.textContent !== css) {
        styleEl.textContent = css;
      }
    }

    function removeStyleElement() {
      doc?.getElementById?.(STYLE_ID)?.remove?.();
    }

    function cleanupStaleNodes(selector, keepEl = null) {
      const nodes = doc?.querySelectorAll?.(selector);
      if (!nodes) return;
      for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i];
        if (node && node !== keepEl) node.remove?.();
      }
    }

    function setRootActiveAttr(active) {
      const html = doc?.documentElement;
      if (!html) return;
      if (active) setAttrIfChanged(html, CARD_ATTR, '1');
      else if (html.hasAttribute?.(CARD_ATTR)) html.removeAttribute?.(CARD_ATTR);
    }

    function currentProfile() {
      return readUserProfile(getStore(), doc);
    }

    function currentAccountKey(profile = currentProfile()) {
      return (profile?.email || 'default').trim().toLowerCase() || 'default';
    }

    function activeMode(profile = currentProfile()) {
      const profileIsGcp = resolveGcpFlagFromStatus(
        getStore()?.getState?.()?.userStatus,
        hostState.onboardingIsGcpTos,
      );
      return resolveEffectiveMode(
        hostState.settings?.mode,
        { tier: profile?.tier, usesGcpTos: profileIsGcp },
        hostState.onboardingIsGcpTos,
      );
    }

    function applyArc(el, fraction, arcLen) {
      if (!el) return;
      if (typeof fraction !== 'number' || !Number.isFinite(fraction) || fraction <= 0.001) {
        setAttrIfChanged(el, 'stroke-dasharray', `0 ${(arcLen + 10).toFixed(0)}`);
        if (el.style) el.style.opacity = '0';
        el.removeAttribute?.('data-tone');
        return;
      }
      const clamped = Math.max(0, Math.min(1, fraction));
      const len = Math.max(0.4, Math.min(arcLen, arcLen * clamped));
      setAttrIfChanged(el, 'stroke-dasharray', `${len.toFixed(2)} ${(arcLen + 10).toFixed(0)}`);
      if (el.style) el.style.opacity = '1';
      setAttrIfChanged(el, 'data-tone', quotaTone(clamped));
    }

    function renderDualArcs() {
      const mode = activeMode();
      if (mode === 'gcp') {
        const snap = hostState.gcpSnapshot;
        if (snap && snap.calibrated) {
          applyArc(arcTopEl, snap.currentFraction, TOP_ARC_LEN);
          applyArc(arcBotEl, snap.totalFraction, BOT_ARC_LEN);
        } else {
          applyArc(arcTopEl, null, TOP_ARC_LEN);
          applyArc(arcBotEl, null, BOT_ARC_LEN);
        }
        return;
      }
      applyArc(arcTopEl, quotaState.fiveHour?.fraction, TOP_ARC_LEN);
      applyArc(arcBotEl, quotaState.weekly?.fraction, BOT_ARC_LEN);
    }

    function setQuotaFocus(zone) {
      const next = zone === 'top' || zone === 'bottom' ? zone : '';
      focusedArc = next;
      if (quotaEl) {
        if (next) setAttrIfChanged(quotaEl, 'data-focus', next);
        else quotaEl.removeAttribute?.('data-focus');
      }
      if (acctPopoverEl) {
        acctPopoverEl.removeAttribute?.('data-open');
      }
      if (popoverEl) {
        if (next && !calibrationOpen) setAttrIfChanged(popoverEl, 'data-focus', next);
        else popoverEl.removeAttribute?.('data-focus');
      }
    }

    function makeProgressRow(labelText, rightText, fraction, subText, rowKey = '') {
      const row = doc.createElement('div');
      row.className = 'ag-cmp-pop-row';
      if (rowKey === 'top' || rowKey === 'bottom') {
        row.setAttribute('data-row', rowKey);
        row.addEventListener?.('mouseenter', () => {
          setQuotaFocus(rowKey);
        });
      }

      const meta = doc.createElement('div');
      meta.className = 'ag-cmp-pop-meta';
      const lbl = doc.createElement('span');
      lbl.className = 'ag-cmp-pop-lbl';
      lbl.textContent = labelText;
      const pct = doc.createElement('span');
      pct.className = 'ag-cmp-pop-pct';
      pct.textContent = rightText;
      meta.appendChild(lbl);
      meta.appendChild(pct);

      const bar = doc.createElement('div');
      bar.className = 'ag-cmp-pop-bar';
      const fill = doc.createElement('div');
      fill.className = 'ag-cmp-pop-bar-fill';
      const hasFrac = typeof fraction === 'number' && Number.isFinite(fraction);
      fill.style.width = `${hasFrac ? Math.max(0, Math.min(100, fraction * 100)) : 0}%`;
      fill.setAttribute('data-tone', quotaTone(fraction));
      bar.appendChild(fill);

      row.appendChild(meta);
      row.appendChild(bar);

      if (subText) {
        const sub = doc.createElement('div');
        sub.className = 'ag-cmp-pop-sub';
        sub.textContent = subText;
        row.appendChild(sub);
      }
      return row;
    }

    function openCalibrationForm() {
      const snap = hostState.gcpSnapshot;
      const cfg = hostState.settings || {};
      draftForm = {
        pricingMode: cfg.pricingMode || 'standard',
        rateMultiplier: String(cfg.rateMultiplier ?? 1),
        currentRemainingUsd: snap?.calibrated ? String(snap.currentRemainingUsd) : '',
        currentTotalUsd: snap?.calibrated ? String(snap.currentTotalUsd) : '',
        totalRemainingUsd: snap?.calibrated ? String(snap.totalRemainingUsd) : '',
        totalTotalUsd: snap?.calibrated ? String(snap.totalTotalUsd) : '',
        monthlyGrantUsd: snap?.monthlyGrantUsd > 0 ? String(snap.monthlyGrantUsd) : '',
        monthlyGrantDay: String(snap?.monthlyGrantDay || 1),
        error: '',
      };
      calibrationOpen = true;
      openPopover();
    }

    function renderPopoverCalibration() {
      const txt = getText();
      popTitleEl.textContent = txt.formTitle;
      if (popGearEl) popGearEl.hidden = false;
      if (acctPopoverEl) {
        acctPopoverEl.removeAttribute?.('data-open');
      }
      if (popoverEl) {
        popoverEl.setAttribute('data-interactive', '1');
        popoverEl.removeAttribute?.('data-focus');
      }
      popBodyEl.textContent = '';

      const form = doc.createElement('form');
      form.className = 'ag-cmp-form';

      const makeInputField = (labelText, key, placeholder, opts = {}) => {
        const wrap = doc.createElement('label');
        wrap.className = 'ag-cmp-field';
        const span = doc.createElement('span');
        span.className = 'ag-cmp-field-lbl';
        span.textContent = labelText;
        const input = doc.createElement('input');
        input.type = 'number';
        input.step = opts.step || 'any';
        input.min = opts.min ?? '0';
        if (opts.max != null) input.max = String(opts.max);
        input.className = 'ag-cmp-input';
        input.placeholder = placeholder;
        input.value = draftForm[key] ?? '';
        input.addEventListener('input', () => {
          draftForm[key] = input.value;
        });
        wrap.appendChild(span);
        wrap.appendChild(input);
        return wrap;
      };

      const grid1 = doc.createElement('div');
      grid1.className = 'ag-cmp-field-grid';
      grid1.appendChild(makeInputField(txt.curRemLabel, 'currentRemainingUsd', 'e.g. 120'));
      grid1.appendChild(makeInputField(txt.curTotLabel, 'currentTotalUsd', 'e.g. 300'));
      form.appendChild(grid1);

      const grid2 = doc.createElement('div');
      grid2.className = 'ag-cmp-field-grid';
      grid2.appendChild(makeInputField(txt.totRemLabel, 'totalRemainingUsd', 'e.g. 620'));
      grid2.appendChild(makeInputField(txt.totTotLabel, 'totalTotalUsd', 'e.g. 1000'));
      form.appendChild(grid2);

      const gridGrant = doc.createElement('div');
      gridGrant.className = 'ag-cmp-field-grid';
      gridGrant.appendChild(makeInputField(txt.monthlyGrantLabel, 'monthlyGrantUsd', 'e.g. 10'));
      gridGrant.appendChild(
        makeInputField(txt.monthlyGrantDayLabel, 'monthlyGrantDay', '1', { min: '1', max: 31, step: '1' }),
      );
      form.appendChild(gridGrant);

      const grid3 = doc.createElement('div');
      grid3.className = 'ag-cmp-field-grid';

      const pField = doc.createElement('label');
      pField.className = 'ag-cmp-field';
      const pLbl = doc.createElement('span');
      pLbl.className = 'ag-cmp-field-lbl';
      pLbl.textContent = txt.pricingLabel;
      const pSel = doc.createElement('select');
      pSel.className = 'ag-cmp-select';
      for (const [val, label] of [
        ['standard', txt.pricingStandard],
        ['promo', txt.pricingPromo],
      ]) {
        const opt = doc.createElement('option');
        opt.value = val;
        opt.textContent = label;
        pSel.appendChild(opt);
      }
      pSel.value = draftForm.pricingMode;
      pSel.addEventListener('change', () => {
        draftForm.pricingMode = pSel.value;
      });
      pField.appendChild(pLbl);
      pField.appendChild(pSel);
      grid3.appendChild(pField);

      grid3.appendChild(makeInputField(txt.multiplierLabel, 'rateMultiplier', '1'));
      form.appendChild(grid3);

      if (draftForm.error) {
        const errEl = doc.createElement('div');
        errEl.className = 'ag-cmp-form-err';
        errEl.textContent = draftForm.error;
        form.appendChild(errEl);
      }

      const actions = doc.createElement('div');
      actions.className = 'ag-cmp-actions';

      if (hostState.gcpSnapshot?.calibrated) {
        const resetBtn = doc.createElement('button');
        resetBtn.type = 'button';
        resetBtn.className = 'ag-cmp-btn ag-cmp-btn-danger';
        resetBtn.textContent = txt.resetBtn;
        resetBtn.addEventListener('click', async (ev) => {
          ev.stopPropagation();
          const res = await rpcCall('gcp.reset', { accountKey: currentAccountKey() });
          if (res && !res.error) hostState = { ...hostState, ...res };
          calibrationOpen = false;
          draftForm = null;
          renderDualArcs();
          updatePopoverContent();
          positionPopover();
        });
        actions.appendChild(resetBtn);
      }

      const cancelBtn = doc.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'ag-cmp-btn';
      cancelBtn.textContent = txt.cancelBtn;
      cancelBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        calibrationOpen = false;
        draftForm = null;
        updatePopoverContent();
        positionPopover();
      });

      const saveBtn = doc.createElement('button');
      saveBtn.type = 'submit';
      saveBtn.className = 'ag-cmp-btn ag-cmp-btn-primary';
      saveBtn.textContent = txt.saveBtn;
      actions.appendChild(cancelBtn);
      actions.appendChild(saveBtn);
      form.appendChild(actions);

      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        ev.stopPropagation();

        const mult = Number(draftForm.rateMultiplier || 1);
        const settingsRes = await rpcCall('settings.update', {
          accountKey: currentAccountKey(),
          patch: {
            pricingMode: draftForm.pricingMode,
            rateMultiplier: Number.isFinite(mult) && mult > 0 ? mult : 1,
          },
        });
        if (settingsRes && !settingsRes.error) {
          hostState = { ...hostState, ...settingsRes };
        }

        const hasCreditInput = draftForm.currentRemainingUsd !== '' || draftForm.totalRemainingUsd !== '';
        if (hasCreditInput) {
          const curRem = Number(draftForm.currentRemainingUsd);
          const totRem = Number(draftForm.totalRemainingUsd);
          const curTot = draftForm.currentTotalUsd === '' ? curRem : Number(draftForm.currentTotalUsd);
          const totTot = draftForm.totalTotalUsd === '' ? totRem : Number(draftForm.totalTotalUsd);
          const grantUsd = draftForm.monthlyGrantUsd === '' ? 0 : Number(draftForm.monthlyGrantUsd);
          const grantDayRaw = draftForm.monthlyGrantDay === '' ? 1 : Number(draftForm.monthlyGrantDay);
          if (
            !Number.isFinite(curRem) || curRem < 0 ||
            !Number.isFinite(totRem) || totRem < 0 ||
            !Number.isFinite(curTot) || curTot < 0 ||
            !Number.isFinite(totTot) || totTot < 0 ||
            !Number.isFinite(grantUsd) || grantUsd < 0
          ) {
            draftForm.error = txt.invalidAmount;
            renderPopoverCalibration();
            positionPopover();
            return;
          }
          const monthlyGrantDay = Math.max(1, Math.min(31, Math.trunc(Number.isFinite(grantDayRaw) ? grantDayRaw : 1)));
          const calRes = await rpcCall('gcp.calibrate', {
            accountKey: currentAccountKey(),
            currentRemainingUsd: curRem,
            currentTotalUsd: curTot,
            totalRemainingUsd: totRem,
            totalTotalUsd: totTot,
            monthlyGrantUsd: grantUsd,
            monthlyGrantDay,
          });
          if (calRes && !calRes.error) {
            hostState = { ...hostState, ...calRes };
          }
        }

        calibrationOpen = false;
        draftForm = null;
        lastSig = '';
        sync();
        renderDualArcs();
        updatePopoverContent();
        positionPopover();
      });

      popBodyEl.appendChild(form);
    }

    function updatePopoverContent() {
      if (!popoverEl || !popBodyEl) return;
      if (calibrationOpen) {
        renderPopoverCalibration();
        return;
      }
      const lang = getLang();
      const txt = getText();
      const mode = activeMode();
      const isGcp = mode === 'gcp';
      if (popGearEl) {
        popGearEl.hidden = !isGcp;
        if (txt.editBtnTitle) popGearEl.setAttribute('title', txt.editBtnTitle);
      }
      popoverEl.setAttribute('data-interactive', isGcp ? '1' : '0');
      popBodyEl.textContent = '';

      if (isGcp) {
        popTitleEl.textContent = txt.gcpTitle;
        const snap = hostState.gcpSnapshot;
        if (!snap || !snap.calibrated) {
          const box = doc.createElement('div');
          box.className = 'ag-cmp-uncal-box';
          const t = doc.createElement('div');
          t.className = 'ag-cmp-uncal-title';
          t.textContent = txt.uncalibratedTitle;
          const h = doc.createElement('div');
          h.className = 'ag-cmp-uncal-hint';
          h.textContent = txt.uncalibratedHint;
          const cta = doc.createElement('button');
          cta.type = 'button';
          cta.className = 'ag-cmp-btn ag-cmp-btn-primary';
          cta.textContent = txt.calibrateBtn;
          cta.addEventListener('click', (ev) => {
            ev.stopPropagation();
            openCalibrationForm();
          });
          box.appendChild(t);
          box.appendChild(h);
          box.appendChild(cta);
          popBodyEl.appendChild(box);
          return;
        }

        const rows = doc.createElement('div');
        rows.className = 'ag-cmp-pop-rows';
        const curPct = Math.round((snap.currentFraction ?? 0) * 100);
        const totPct = Math.round((snap.totalFraction ?? 0) * 100);
        rows.appendChild(
          makeProgressRow(
            txt.labelCurrentCredit,
            `${curPct}%`,
            snap.currentFraction,
            `${formatUsd(snap.currentRemainingUsd)} / ${formatUsd(snap.currentTotalUsd)}`,
            'top',
          ),
        );
        const totBaseText = `${formatUsd(snap.totalRemainingUsd)} / ${formatUsd(snap.totalTotalUsd)}`;
        const totSubText = snap.accruedMonthlyGrantUsd > 0
          ? `${totBaseText} · ${txt.monthlyGrantApplied || '+'} +${formatUsd(snap.accruedMonthlyGrantUsd)}`
          : totBaseText;
        rows.appendChild(
          makeProgressRow(
            txt.labelTotalCredit,
            `${totPct}%`,
            snap.totalFraction,
            totSubText,
            'bottom',
          ),
        );
        popBodyEl.appendChild(rows);

        const foot = doc.createElement('div');
        foot.className = 'ag-cmp-pop-foot';
        const left = doc.createElement('span');
        left.textContent = `${txt.spentSinceCal}: ${formatUsd(snap.spentSinceCalibrationUsd)} (${snap.requestCount} ${txt.requestsSuffix})`;
        foot.appendChild(left);
        if (snap.unpricedCount > 0) {
          const warn = doc.createElement('span');
          warn.textContent = txt.unpricedNotice;
          foot.appendChild(warn);
        }
        popBodyEl.appendChild(foot);
        return;
      }

      popTitleEl.textContent = txt.subTitle;
      const now = Date.now();
      const rows = doc.createElement('div');
      rows.className = 'ag-cmp-pop-rows';
      const i18n = getI18n();

      const buildSubRow = (label, bucket, rowKey) => {
        const frac = bucket?.fraction;
        const hasFrac = typeof frac === 'number' && Number.isFinite(frac);
        const right = hasFrac
          ? `${Math.round(frac * 100)}%`
          : quotaState.loading && quotaState.fetchedAtMs === 0
            ? txt.syncing
            : '-';
        let sub = '';
        if (hasFrac) {
          sub = i18n ? i18n.formatResetCountdown(bucket.resetTimeMs, now, lang) : '';
          if (!sub && frac >= 0.999) sub = txt.untouched;
        } else if (!quotaState.loading && quotaState.fetchedAtMs > 0) {
          sub = txt.unavailable;
        }
        return makeProgressRow(label, right, hasFrac ? frac : null, sub, rowKey);
      };

      rows.appendChild(buildSubRow(txt.label5h, quotaState.fiveHour, 'top'));
      rows.appendChild(buildSubRow(txt.labelWeekly, quotaState.weekly, 'bottom'));
      popBodyEl.appendChild(rows);
    }

    function ensurePopover() {
      if (!doc?.body) return null;
      if (popoverEl && popoverEl.isConnected) {
        cleanupStaleNodes(`[data-testid="${POPOVER_TESTID}"]`, popoverEl);
        return popoverEl;
      }
      cleanupStaleNodes(`[data-testid="${POPOVER_TESTID}"]`, null);
      const pop = doc.createElement('div');
      pop.className = POPOVER_CLASS;
      pop.setAttribute('data-testid', POPOVER_TESTID);
      pop.setAttribute('role', 'dialog');
      pop.hidden = true;
      markNoTr(pop);

      const head = doc.createElement('div');
      head.className = 'ag-cmp-pop-head';

      const titleWrap = doc.createElement('div');
      titleWrap.className = 'ag-cmp-pop-title-wrap';
      titleWrap.appendChild(buildPopStarSvg(doc));
      const titleSpan = doc.createElement('span');
      titleWrap.appendChild(titleSpan);

      const gear = doc.createElement('button');
      gear.type = 'button';
      gear.className = 'ag-cmp-pop-gear';
      gear.setAttribute('data-testid', 'ag-cmp-calibrate-btn');
      gear.setAttribute('title', getText().editBtnTitle || 'Settings');
      gear.appendChild(buildGearSvg(doc));
      gear.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        if (calibrationOpen) {
          calibrationOpen = false;
          draftForm = null;
          updatePopoverContent();
          positionPopover();
        } else {
          openCalibrationForm();
        }
      });

      head.appendChild(titleWrap);
      head.appendChild(gear);

      const body = doc.createElement('div');
      pop.appendChild(head);
      pop.appendChild(body);

      pop.addEventListener('mouseenter', () => {
        clearHidePopTimer();
        popoverOpen = true;
        setAttrIfChanged(pop, 'data-open', '1');
      });
      pop.addEventListener('mouseleave', () => {
        setQuotaFocus('');
        if (!calibrationOpen) closePopover(false);
      });

      doc.body.appendChild(pop);
      cleanupStaleNodes(`[data-testid="${POPOVER_TESTID}"]`, pop);
      popoverEl = pop;
      popTitleEl = titleSpan;
      popGearEl = gear;
      popBodyEl = body;
      return pop;
    }

    function positionPopover() {
      if (!popoverEl || !quotaEl) return;
      const rect = quotaEl.getBoundingClientRect?.();
      if (!rect) return;
      const vw = Number(win?.innerWidth) || 1280;
      const vh = Number(win?.innerHeight) || 800;
      const popRect = popoverEl.getBoundingClientRect?.() || {};
      const popW = popRect.width > 0 ? popRect.width : 248;
      const popH = popRect.height > 0 ? popRect.height : 150;
      const left = Math.max(8, Math.min(vw - popW - 8, rect.left + rect.width / 2 - popW / 2));
      let top = rect.top - popH - 6;
      let placement = 'above';
      if (top < 8) {
        top = Math.min(vh - popH - 8, rect.bottom + 6);
        placement = 'below';
      }
      setAttrIfChanged(popoverEl, 'data-placement', placement);
      if (popoverEl.style) {
        popoverEl.style.left = `${Math.round(left)}px`;
        popoverEl.style.top = `${Math.round(top)}px`;
      }
    }

    function openPopover() {
      clearHidePopTimer();
      const pop = ensurePopover();
      if (!pop) return;
      popoverOpen = true;
      if (cardEl && cardEl.hasAttribute?.('title')) {
        savedCardTitle = cardEl.getAttribute('title') || '';
        cardEl.removeAttribute('title');
      }
      pop.hidden = false;
      updatePopoverContent();
      positionPopover();
      if (focusedArc && !calibrationOpen) setAttrIfChanged(pop, 'data-focus', focusedArc);
      else pop.removeAttribute?.('data-focus');
      setAttrIfChanged(pop, 'data-open', '1');
    }

    function closePopover(immediate = false) {
      clearHidePopTimer();
      popoverOpen = false;
      calibrationOpen = false;
      draftForm = null;
      setQuotaFocus('');
      if (cardEl && savedCardTitle && !cardEl.hasAttribute?.('title')) {
        setAttrIfChanged(cardEl, 'title', savedCardTitle);
        savedCardTitle = '';
      }
      if (!popoverEl) return;
      if (immediate) {
        popoverEl.removeAttribute?.('data-open');
        popoverEl.hidden = true;
      } else {
        hidePopTimer = setTimeout(() => {
          hidePopTimer = 0;
          if (!popoverOpen && !calibrationOpen && popoverEl) {
            popoverEl.removeAttribute?.('data-open');
            hideFadeTimer = setTimeout(() => {
              hideFadeTimer = 0;
              if (!popoverOpen && !calibrationOpen && popoverEl) {
                popoverEl.hidden = true;
              }
            }, 145);
          }
        }, POPOVER_LEAVE_DELAY_MS);
      }
    }

    function syncActiveAccountWithHost(groupsOverride = null) {
      if (isDestroyed() || switchingInProgress || addingInProgress) return Promise.resolve(null);
      const profile = currentProfile();
      if (!profile.email || !profile.email.includes('@')) return Promise.resolve(null);
      const userTier = getStore()?.getState?.()?.userStatus?.userTier || null;
      const groups = Array.isArray(groupsOverride) ? groupsOverride : lastQuotaGroups;
      return Promise.resolve()
        .then(() =>
          rpcCall('accounts.syncActive', {
            snapshot: {
              email: profile.email,
              name: profile.name || '',
              avatarUrl: profile.avatarUrl || '',
              tier: userTier ? { id: String(userTier.id || ''), name: String(userTier.name || '') } : { id: '', name: '' },
              groups,
            },
          }),
        )
        .then((res) => {
          if (!res || isDestroyed() || switchingInProgress) return null;
          if (Array.isArray(res.accounts)) {
            accountsState = {
              activeId: res.activeId || '',
              accounts: res.accounts,
              vaultSupported: res.vaultSupported !== false,
              ...(res.vaultReason ? { vaultReason: res.vaultReason } : {}),
            };
            if (acctPopoverOpen) {
              renderAccountPopover();
              positionAccountPopover();
            }
          }
          return res;
        })
        .catch(() => null);
    }

    function loadAccountsList() {
      if (isDestroyed()) return Promise.resolve(null);
      return Promise.resolve()
        .then(() => rpcCall('accounts.list'))
        .then((res) => {
          if (!res || isDestroyed()) return null;
          if (Array.isArray(res.accounts)) {
            accountsState = {
              activeId: res.activeId || '',
              accounts: res.accounts,
              vaultSupported: res.vaultSupported !== false,
              ...(res.vaultReason ? { vaultReason: res.vaultReason } : {}),
            };
            if (acctPopoverOpen) {
              renderAccountPopover();
              positionAccountPopover();
            }
          }
          return res;
        })
        .catch(() => null);
    }

    function buildAccountAvatar(acct) {
      const box = doc.createElement('span');
      box.className = 'ag-cmp-acct-avatar';
      const url = sanitizeAvatarUrl(acct.avatarUrl);
      const initial = getInitial(acct.name, acct.email);
      if (url && url !== failedAvatarUrl) {
        const img = doc.createElement('img');
        img.className = 'ag-cmp-avatar-img';
        img.alt = '';
        img.referrerPolicy = 'no-referrer';
        img.setAttribute?.('referrerpolicy', 'no-referrer');
        img.onerror = () => {
          failedAvatarUrl = url;
          box.textContent = '';
          const fb = doc.createElement('span');
          fb.className = 'ag-cmp-avatar-fallback';
          fb.textContent = initial;
          box.appendChild(fb);
        };
        img.src = url;
        box.appendChild(img);
      } else {
        const fb = doc.createElement('span');
        fb.className = 'ag-cmp-avatar-fallback';
        fb.textContent = initial;
        box.appendChild(fb);
      }
      return box;
    }

    function buildRingedAvatar(acct, sizeClass, parsedTier) {
      const fam = parsedTier?.family || 'none';
      const ringFamily =
        fam === 'pro' || fam === 'ultra' || fam === 'plus' || fam === 'team' || fam === 'gcp' ? fam : 'none';
      const wrap = doc.createElement('span');
      wrap.className = `ag-cmp-acct-avring ${sizeClass}`;
      wrap.setAttribute('data-ring', ringFamily);
      wrap.appendChild(buildAccountAvatar(acct));
      return wrap;
    }

    function formatAccountRpcError(rawMsg, fallback, txt) {
      const msg = String(rawMsg || '').trim();
      if (msg.includes('Unsupported RPC method') && txt?.acctDaemonRestartNeeded) {
        return txt.acctDaemonRestartNeeded;
      }
      return msg || fallback;
    }

    async function performSwitchAccount(accountId) {
      const txt = getText();
      pendingConfirmAccountId = '';
      pendingRemoveId = '';
      switchingInProgress = true;
      acctBanner = { tone: 'info', text: txt.acctSwitching };
      renderAccountPopover();
      try {
        const res = await rpcCall('accounts.switch', { accountId, relaunch: true });
        if (!res || res.error) {
          throw new Error(formatAccountRpcError(res?.error, '切换失败', txt));
        }
        if (Array.isArray(res.accounts)) {
          accountsState = {
            activeId: res.activeId || '',
            accounts: res.accounts,
            vaultSupported: res.vaultSupported !== false,
            ...(res.vaultReason ? { vaultReason: res.vaultReason } : {}),
          };
        }
        if (res.manualRestartRequired || !res.relaunching) {
          switchingInProgress = false;
          acctBanner = res.manualRestartRequired ? { tone: 'warn', text: txt.acctManualRestart } : null;
          renderAccountPopover();
          positionAccountPopover();
        }
      } catch (err) {
        switchingInProgress = false;
        acctBanner = { tone: 'error', text: formatAccountRpcError(err?.message, '切换账号失败', txt) };
        renderAccountPopover();
        positionAccountPopover();
      }
    }

    function requestSwitchAccount(acct) {
      if (switchingInProgress || addingInProgress) return;
      const isCurrent = acct.id && acct.id === accountsState.activeId;
      if (isCurrent) {
        closeAccountSwitcher(true);
        return;
      }
      if (acct.hasCredential === false) {
        acctBanner = { tone: 'warn', text: `${acct.email} ${getText().acctReloginNeeded}` };
        renderAccountPopover();
        positionAccountPopover();
        return;
      }
      if (hasRunningTurn() && pendingConfirmAccountId !== acct.id) {
        pendingConfirmAccountId = acct.id;
        pendingRemoveId = '';
        acctBanner = null;
        renderAccountPopover();
        positionAccountPopover();
        return;
      }
      void performSwitchAccount(acct.id);
    }

    async function startAddAccount() {
      const txt = getText();
      if (switchingInProgress || addingInProgress) return;
      if (accountsState?.vaultSupported === false) {
        acctBanner = { tone: 'error', text: accountsState.vaultReason || txt.acctVaultUnsupported };
        renderAccountPopover();
        positionAccountPopover();
        return;
      }
      const authSvc = getAuthService() || findHostAuthService(doc);
      if (!authSvc || typeof authSvc.loginWithRedirect !== 'function') {
        acctBanner = { tone: 'error', text: txt.acctNoAuthService };
        renderAccountPopover();
        positionAccountPopover();
        return;
      }

      pendingConfirmAccountId = '';
      pendingRemoveId = '';
      addCancelled = false;
      addingInProgress = true;
      acctBanner = { tone: 'info', text: txt.acctWaitingLogin, showCancel: true };
      renderAccountPopover();
      positionAccountPopover();

      const prevEmail = String(currentProfile().email || '').trim().toLowerCase();
      let prevCredHash = '';
      try {
        const prep = await rpcCall('accounts.prepareAdd');
        if (!prep || prep.error) throw new Error(formatAccountRpcError(prep?.error, '无法备份当前账号凭证', txt));
        prevCredHash = typeof prep.prevCredHash === 'string' ? prep.prevCredHash : '';

        await authSvc.loginWithRedirect({});
        if (addCancelled) {
          addingInProgress = false;
          acctBanner = { tone: 'info', text: txt.acctLoginCancelled };
          renderAccountPopover();
          positionAccountPopover();
          return;
        }
        await authSvc.refreshUserStatus?.().catch(() => {});
        await authSvc.checkCurrentAuthStatus?.().catch(() => {});

        const deadline = Date.now() + 5000;
        while (Date.now() < deadline && !addCancelled) {
          const nextEmail = String(currentProfile().email || '').trim().toLowerCase();
          if (nextEmail && nextEmail !== prevEmail) break;
          await new Promise((r) => setTimeout(r, 250));
        }
        if (addCancelled) {
          addingInProgress = false;
          acctBanner = { tone: 'info', text: txt.acctLoginCancelled };
          renderAccountPopover();
          positionAccountPopover();
          return;
        }

        await refreshQuota(true).catch(() => {});
        await syncActiveAccountWithHost().catch(() => {});

        const capEmail = String(currentProfile().email || '').trim();
        const done = await rpcCall('accounts.completeAdd', {
          email: capEmail,
          prevEmail,
          prevCredHash,
          relaunch: true,
        });
        if (!done || done.error) throw new Error(formatAccountRpcError(done?.error, '保存新账号失败', txt));
        if (Array.isArray(done.accounts)) {
          accountsState = {
            activeId: done.activeId || '',
            accounts: done.accounts,
            vaultSupported: done.vaultSupported !== false,
            ...(done.vaultReason ? { vaultReason: done.vaultReason } : {}),
          };
        }
        if (done.relaunching) {
          addingInProgress = false;
          switchingInProgress = true;
          acctBanner = { tone: 'info', text: txt.acctSwitching };
          renderAccountPopover();
          positionAccountPopover();
        } else {
          addingInProgress = false;
          acctBanner = done.manualRestartRequired ? { tone: 'warn', text: txt.acctManualRestart } : null;
          renderAccountPopover();
          positionAccountPopover();
        }
      } catch (err) {
        addingInProgress = false;
        if (addCancelled) {
          acctBanner = { tone: 'info', text: txt.acctLoginCancelled };
        } else {
          acctBanner = { tone: 'error', text: formatAccountRpcError(err?.message, '添加账号失败', txt) };
        }
        renderAccountPopover();
        positionAccountPopover();
      }
    }

    function cancelAddAccount() {
      addCancelled = true;
      const authSvc = getAuthService() || findHostAuthService(doc);
      try {
        void authSvc?.cancelLogin?.();
      } catch {}
    }

    function buildHeroMeter(labelText, bucket) {
      const meter = doc.createElement('div');
      meter.className = 'ag-cmp-acct-meter';
      const hasFrac = typeof bucket?.fraction === 'number' && Number.isFinite(bucket.fraction);
      const clamped = hasFrac ? Math.max(0, Math.min(1, bucket.fraction)) : 0;
      const tone = hasFrac ? quotaTone(clamped) : 'muted';
      const pctNum = Math.round(clamped * 100);

      const head = doc.createElement('div');
      head.className = 'ag-cmp-acct-mhead';

      const lbl = doc.createElement('span');
      lbl.className = 'ag-cmp-acct-mlbl';
      lbl.textContent = labelText;

      const pct = doc.createElement('span');
      pct.className = 'ag-cmp-acct-mpct';
      pct.setAttribute('data-tone', tone);
      pct.textContent = hasFrac ? `${pctNum}%` : '-';

      head.appendChild(lbl);
      head.appendChild(pct);
      meter.appendChild(head);

      const track = doc.createElement('div');
      track.className = 'ag-cmp-acct-mtrack';
      const fill = doc.createElement('div');
      fill.className = 'ag-cmp-acct-mfill';
      fill.setAttribute('data-tone', tone);
      if (fill.style) fill.style.width = hasFrac ? `${pctNum}%` : '0%';
      track.appendChild(fill);
      meter.appendChild(track);
      return meter;
    }

    function buildRowMetricLine(shortLbl, fullLbl, bucket) {
      const hasFrac = typeof bucket?.fraction === 'number' && Number.isFinite(bucket.fraction);
      const tone = hasFrac ? quotaTone(bucket.fraction) : 'muted';
      const pctText = hasFrac ? `${Math.round(bucket.fraction * 100)}%` : '-';

      const line = doc.createElement('span');
      line.className = 'ag-cmp-acct-mline';
      line.setAttribute('data-tone', tone);
      line.setAttribute('title', `${fullLbl} ${pctText}`);

      const k = doc.createElement('span');
      k.className = 'ag-cmp-acct-mk';
      k.textContent = shortLbl;

      const v = doc.createElement('span');
      v.className = 'ag-cmp-acct-mv';
      v.textContent = pctText;

      line.appendChild(k);
      line.appendChild(v);
      return line;
    }

    function renderAccountPopover() {
      if (!acctPopoverEl || !acctBodyEl) return;
      const lang = getLang();
      const txt = getText();
      const i18n = getI18n();
      const now = Date.now();
      acctBodyEl.textContent = '';

      const liveProfile = currentProfile();
      const rawAccounts = Array.isArray(accountsState?.accounts) ? accountsState.accounts : [];
      const displayAccounts =
        rawAccounts.length > 0
          ? rawAccounts
          : liveProfile.email
            ? [
                {
                  id: 'current',
                  email: liveProfile.email,
                  name: liveProfile.name,
                  avatarUrl: liveProfile.avatarUrl,
                  tier: { id: '', name: liveProfile.tier?.label || '' },
                  groups: lastQuotaGroups,
                  hasCredential: true,
                  syncedAtMs: quotaState.fetchedAtMs || now,
                },
              ]
            : [];

      const activeId =
        accountsState?.activeId ||
        displayAccounts.find((a) => a.email?.toLowerCase() === liveProfile.email?.toLowerCase())?.id ||
        displayAccounts[0]?.id ||
        '';
      const activeAcct = displayAccounts.find((a) => a.id === activeId) || displayAccounts[0] || null;
      const otherAccounts = activeAcct ? displayAccounts.filter((a) => a.id !== activeAcct.id) : [];

      // Group 1: Compact Material 3 Expressive segmented card stack
      const accountsGroup = doc.createElement('div');
      accountsGroup.className = 'ag-cmp-acct-group';
      accountsGroup.setAttribute('data-group', 'accounts');

      // Item 1: Compact Active Account Hero Card
      if (activeAcct) {
        const activeTier = parseSubscriptionTier(activeAcct.tier);
        const hero = doc.createElement('div');
        hero.className = 'ag-cmp-acct-hero';
        hero.setAttribute('data-acct-id', activeAcct.id);
        hero.setAttribute('data-active', '1');

        const heroTop = doc.createElement('div');
        heroTop.className = 'ag-cmp-acct-hero-top';
        heroTop.appendChild(buildRingedAvatar(activeAcct, 'is-hero', activeTier));

        const ident = doc.createElement('div');
        ident.className = 'ag-cmp-acct-ident';

        const line1 = doc.createElement('div');
        line1.className = 'ag-cmp-acct-hero-line1';

        const nameRow = doc.createElement('div');
        nameRow.className = 'ag-cmp-acct-namerow';
        const nm = doc.createElement('span');
        nm.className = 'ag-cmp-acct-name';
        nm.textContent = activeAcct.name || activeAcct.email.split('@')[0];
        nameRow.appendChild(nm);

        if (activeTier.label) {
          const pill = doc.createElement('span');
          pill.className = 'ag-cmp-acct-tier-pill';
          pill.setAttribute('data-tier', activeTier.family);
          pill.textContent = activeTier.label;
          nameRow.appendChild(pill);
        }

        const controls = doc.createElement('div');
        controls.className = 'ag-cmp-acct-ctrl';

        const seg = doc.createElement('div');
        seg.className = 'ag-cmp-acct-seg';
        for (const [winKey, winLabel] of [
          ['5h', txt.acctWin5h],
          ['weekly', txt.acctWinWeekly],
        ]) {
          const segBtn = doc.createElement('button');
          segBtn.type = 'button';
          segBtn.className = 'ag-cmp-acct-seg-btn';
          segBtn.setAttribute('data-window', winKey);
          if (acctWindow === winKey) segBtn.setAttribute('data-active', '1');
          segBtn.textContent = winLabel;
          segBtn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            if (acctWindow === winKey) return;
            acctWindow = winKey;
            renderAccountPopover();
            positionAccountPopover();
          });
          seg.appendChild(segBtn);
        }

        const refreshBtn = doc.createElement('button');
        refreshBtn.type = 'button';
        refreshBtn.className = 'ag-cmp-acct-refresh';
        if (quotaState.loading) refreshBtn.setAttribute('data-loading', '1');
        refreshBtn.setAttribute('title', txt.acctRefresh);
        refreshBtn.setAttribute('aria-label', txt.acctRefresh);
        refreshBtn.appendChild(buildRefreshSvg(doc));
        refreshBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          if (quotaState.loading) return;
          refreshBtn.setAttribute('data-loading', '1');
          void refreshQuota(true).finally(() => {
            if (acctPopoverOpen) {
              renderAccountPopover();
              positionAccountPopover();
            }
          });
        });

        controls.appendChild(seg);
        controls.appendChild(refreshBtn);

        line1.appendChild(nameRow);
        line1.appendChild(controls);
        ident.appendChild(line1);

        const em = doc.createElement('div');
        em.className = 'ag-cmp-acct-email';
        em.textContent = activeAcct.email || '';
        ident.appendChild(em);

        heroTop.appendChild(ident);
        hero.appendChild(heroTop);

        const activeGroups =
          lastQuotaGroups.length > 0
            ? lastQuotaGroups
            : Array.isArray(activeAcct.groups)
              ? activeAcct.groups
              : [];
        const activePair = resolveAccountQuotaPair(activeGroups, acctWindow, now, {
          isActive: true,
          syncedAtMs: activeAcct.syncedAtMs,
        });
        const meters = doc.createElement('div');
        meters.className = 'ag-cmp-acct-meters';
        meters.appendChild(buildHeroMeter('Gemini', activePair.gemini));
        meters.appendChild(buildHeroMeter('Claude/GPT', activePair.claude));
        hero.appendChild(meters);

        hero.addEventListener('click', (ev) => {
          ev.stopPropagation();
          closeAccountSwitcher(true);
        });
        accountsGroup.appendChild(hero);
      }

      // Items 2..N: Compact Inactive Account Cards
      for (const acct of otherAccounts) {
        const parsedTier = parseSubscriptionTier(acct.tier);
        const row = doc.createElement('div');
        row.className = 'ag-cmp-acct-row';
        row.setAttribute('role', 'menuitem');
        row.setAttribute('tabindex', switchingInProgress || addingInProgress ? '-1' : '0');
        row.setAttribute('data-acct-id', acct.id);
        if (acct.hasCredential === false) row.setAttribute('data-invalid', '1');
        if (Number.isFinite(acct.syncedAtMs) && i18n?.formatRelativeTime) {
          const relTime = i18n.formatRelativeTime(acct.syncedAtMs, now, lang);
          row.setAttribute('title', `${acct.email} · ${txt.acctUpdatedAt} ${relTime}`);
        }

        row.appendChild(buildRingedAvatar(acct, 'is-row', parsedTier));

        const ident = doc.createElement('div');
        ident.className = 'ag-cmp-acct-ident';

        const nameRow = doc.createElement('div');
        nameRow.className = 'ag-cmp-acct-namerow';
        const nm = doc.createElement('span');
        nm.className = 'ag-cmp-acct-name';
        nm.textContent = acct.name || acct.email.split('@')[0];
        nameRow.appendChild(nm);

        if (acct.hasCredential === false) {
          const warn = doc.createElement('span');
          warn.className = 'ag-cmp-acct-relogin';
          warn.textContent = txt.acctReloginNeeded;
          nameRow.appendChild(warn);
        }

        const em = doc.createElement('div');
        em.className = 'ag-cmp-acct-email';
        em.textContent = acct.email || '';

        ident.appendChild(nameRow);
        ident.appendChild(em);
        row.appendChild(ident);

        const right = doc.createElement('div');
        right.className = 'ag-cmp-acct-row-right';

        const pair = resolveAccountQuotaPair(Array.isArray(acct.groups) ? acct.groups : [], acctWindow, now, {
          isActive: false,
          syncedAtMs: acct.syncedAtMs,
        });
        const metrics = doc.createElement('div');
        metrics.className = 'ag-cmp-acct-metrics';
        metrics.appendChild(buildRowMetricLine('G', 'Gemini', pair.gemini));
        metrics.appendChild(buildRowMetricLine('C', 'Claude/GPT', pair.claude));
        right.appendChild(metrics);

        const rmBtn = doc.createElement('button');
        rmBtn.type = 'button';
        rmBtn.className = 'ag-cmp-acct-rm';
        rmBtn.setAttribute('data-testid', 'ag-cmp-acct-remove-btn');
        const confirming = pendingRemoveId === acct.id;
        if (confirming) {
          rmBtn.setAttribute('data-confirm', '1');
          rmBtn.textContent = txt.acctRemove;
        } else {
          rmBtn.setAttribute('title', txt.acctRemove);
          rmBtn.setAttribute('aria-label', txt.acctRemove);
          rmBtn.appendChild(buildCloseSvg(doc));
        }
        rmBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          if (switchingInProgress || addingInProgress) return;
          if (pendingRemoveId !== acct.id) {
            pendingRemoveId = acct.id;
            renderAccountPopover();
            positionAccountPopover();
            return;
          }
          pendingRemoveId = '';
          void rpcCall('accounts.remove', { accountId: acct.id }).then((res) => {
            if (res && !res.error && Array.isArray(res.accounts)) {
              accountsState = {
                activeId: res.activeId || '',
                accounts: res.accounts,
                vaultSupported: res.vaultSupported !== false,
                ...(res.vaultReason ? { vaultReason: res.vaultReason } : {}),
              };
            } else if (res?.error) {
              acctBanner = { tone: 'error', text: formatAccountRpcError(res.error, '移除账号失败', txt) };
            }
            renderAccountPopover();
            positionAccountPopover();
          });
        });
        right.appendChild(rmBtn);
        row.appendChild(right);

        row.addEventListener('click', (ev) => {
          ev.stopPropagation();
          if (pendingRemoveId && pendingRemoveId !== acct.id) {
            pendingRemoveId = '';
          }
          requestSwitchAccount(acct);
        });
        row.addEventListener('keydown', (ev) => {
          if (ev.key === 'Enter' || ev.key === ' ') {
            ev.preventDefault();
            ev.stopPropagation();
            requestSwitchAccount(acct);
          }
        });

        accountsGroup.appendChild(row);
      }

      // Last Item of Group 1: + Add another account
      const addBtn = doc.createElement('button');
      addBtn.type = 'button';
      addBtn.className = 'ag-cmp-acct-action is-add';
      addBtn.setAttribute('data-testid', 'ag-cmp-acct-add-btn');
      addBtn.disabled = switchingInProgress || addingInProgress;
      const addIco = doc.createElement('span');
      addIco.className = 'ag-cmp-acct-action-ico is-add';
      const addBadge = doc.createElement('span');
      addBadge.className = 'ag-cmp-acct-add-badge';
      addBadge.appendChild(buildPlusSvg(doc));
      addIco.appendChild(addBadge);
      const addLbl = doc.createElement('span');
      addLbl.className = 'ag-cmp-acct-action-lbl';
      addLbl.textContent = txt.acctAdd;
      addBtn.appendChild(addIco);
      addBtn.appendChild(addLbl);
      addBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        void startAddAccount();
      });
      accountsGroup.appendChild(addBtn);

      acctBodyEl.appendChild(accountsGroup);

      // Running-turn confirmation guard or status banner between groups
      if (pendingConfirmAccountId) {
        const guard = doc.createElement('div');
        guard.className = 'ag-cmp-acct-banner';
        guard.setAttribute('data-tone', 'warn');

        const msg = doc.createElement('span');
        msg.className = 'ag-cmp-acct-banner-text';
        msg.textContent = txt.acctRunningConfirm;
        guard.appendChild(msg);

        const acts = doc.createElement('div');
        acts.className = 'ag-cmp-acct-banner-acts';
        const cancelBtn = doc.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'ag-cmp-btn';
        cancelBtn.textContent = txt.cancelBtn;
        cancelBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          pendingConfirmAccountId = '';
          renderAccountPopover();
          positionAccountPopover();
        });
        const goBtn = doc.createElement('button');
        goBtn.type = 'button';
        goBtn.className = 'ag-cmp-btn ag-cmp-btn-primary';
        goBtn.setAttribute('data-testid', 'ag-cmp-acct-confirm-switch-btn');
        goBtn.textContent = txt.acctSwitchNow;
        goBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          const targetId = pendingConfirmAccountId;
          pendingConfirmAccountId = '';
          if (targetId) void performSwitchAccount(targetId);
        });
        acts.appendChild(cancelBtn);
        acts.appendChild(goBtn);
        guard.appendChild(acts);
        acctBodyEl.appendChild(guard);
      } else if (acctBanner?.text) {
        const banner = doc.createElement('div');
        banner.className = 'ag-cmp-acct-banner';
        banner.setAttribute('data-tone', acctBanner.tone || 'info');
        const msg = doc.createElement('span');
        msg.className = 'ag-cmp-acct-banner-text';
        msg.textContent = acctBanner.text;
        banner.appendChild(msg);
        if (acctBanner.showCancel) {
          const cancelBtn = doc.createElement('button');
          cancelBtn.type = 'button';
          cancelBtn.className = 'ag-cmp-btn';
          cancelBtn.textContent = txt.cancelBtn;
          cancelBtn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            cancelAddAccount();
          });
          banner.appendChild(cancelBtn);
        }
        acctBodyEl.appendChild(banner);
      }

      // Group 2: Standalone Settings pill card
      const footerGroup = doc.createElement('div');
      footerGroup.className = 'ag-cmp-acct-group';
      footerGroup.setAttribute('data-group', 'footer');

      const settingsAction = doc.createElement('button');
      settingsAction.type = 'button';
      settingsAction.className = 'ag-cmp-acct-action is-settings';
      settingsAction.setAttribute('data-testid', 'ag-cmp-acct-settings-btn');
      const gearIco = doc.createElement('span');
      gearIco.className = 'ag-cmp-acct-action-ico';
      gearIco.appendChild(buildGearSvg(doc));
      const settingsLbl = doc.createElement('span');
      settingsLbl.className = 'ag-cmp-acct-action-lbl';
      settingsLbl.textContent = txt.acctSettings;
      settingsAction.appendChild(gearIco);
      settingsAction.appendChild(settingsLbl);
      settingsAction.addEventListener('click', (ev) => {
        ev.stopPropagation();
        closeAccountSwitcher(true);
        const nativeBtn = doc.querySelector?.(SETTINGS_BTN_SEL) || lastSettingsBtn;
        if (nativeBtn && typeof nativeBtn.click === 'function') {
          nativeBtn.click();
        }
      });

      footerGroup.appendChild(settingsAction);
      acctBodyEl.appendChild(footerGroup);
    }

    function ensureAccountPopover() {
      if (!doc?.body) return null;
      if (acctPopoverEl && acctPopoverEl.isConnected) {
        cleanupStaleNodes(`[data-testid="${ACCT_POPOVER_TESTID}"]`, acctPopoverEl);
        return acctPopoverEl;
      }
      cleanupStaleNodes(`[data-testid="${ACCT_POPOVER_TESTID}"]`, null);
      const pop = doc.createElement('div');
      pop.className = ACCT_POPOVER_CLASS;
      pop.setAttribute('data-testid', ACCT_POPOVER_TESTID);
      pop.setAttribute('role', 'menu');
      pop.hidden = true;
      markNoTr(pop);
      const body = doc.createElement('div');
      body.className = 'ag-cmp-acct-body';
      pop.appendChild(body);
      doc.body.appendChild(pop);
      cleanupStaleNodes(`[data-testid="${ACCT_POPOVER_TESTID}"]`, pop);
      acctPopoverEl = pop;
      acctBodyEl = body;
      return pop;
    }

    function positionAccountPopover() {
      if (!acctPopoverEl || !cardEl) return;
      const rect = cardEl.getBoundingClientRect?.();
      if (!rect) return;
      const vw = Number(win?.innerWidth) || 1280;
      const vh = Number(win?.innerHeight) || 800;
      const popRect = acctPopoverEl.getBoundingClientRect?.() || {};
      const popW = popRect.width > 0 ? popRect.width : 276;
      const popH = popRect.height > 0 ? popRect.height : 260;
      const left = Math.max(8, Math.min(vw - popW - 8, rect.left));
      let top = rect.top - popH - 8;
      let placement = 'above';
      if (top < 8) {
        top = Math.min(vh - popH - 8, rect.bottom + 8);
        placement = 'below';
      }
      setAttrIfChanged(acctPopoverEl, 'data-placement', placement);
      if (acctPopoverEl.style) {
        acctPopoverEl.style.left = `${Math.round(left)}px`;
        acctPopoverEl.style.top = `${Math.round(top)}px`;
      }
    }

    function openAccountSwitcher() {
      closePopover(true);
      clearHideAcctTimer();
      const pop = ensureAccountPopover();
      if (!pop) return;
      acctPopoverOpen = true;
      pendingRemoveId = '';
      if (cardEl && cardEl.hasAttribute?.('title')) {
        savedCardTitle = cardEl.getAttribute('title') || '';
        cardEl.removeAttribute('title');
      }
      pop.hidden = false;
      renderAccountPopover();
      positionAccountPopover();
      setAttrIfChanged(pop, 'data-open', '1');
      setAttrIfChanged(cardEl, 'data-menu-open', '1');
      void loadAccountsList();
      if (
        activeMode() === 'subscription' &&
        !quotaState.loading &&
        (quotaState.fetchedAtMs === 0 || Date.now() - quotaState.fetchedAtMs >= HOVER_STALE_MS)
      ) {
        void refreshQuota(true);
      }
    }

    function closeAccountSwitcher(immediate = false) {
      clearHideAcctTimer();
      acctPopoverOpen = false;
      pendingConfirmAccountId = '';
      pendingRemoveId = '';
      if (!switchingInProgress && !addingInProgress) acctBanner = null;
      cardEl?.removeAttribute?.('data-menu-open');
      if (cardEl && savedCardTitle && !cardEl.hasAttribute?.('title')) {
        setAttrIfChanged(cardEl, 'title', savedCardTitle);
        savedCardTitle = '';
      }
      if (!acctPopoverEl) return;
      if (immediate) {
        acctPopoverEl.removeAttribute?.('data-open');
        acctPopoverEl.hidden = true;
      } else {
        acctPopoverEl.removeAttribute?.('data-open');
        hideAcctFadeTimer = setTimeout(() => {
          hideAcctFadeTimer = 0;
          if (!acctPopoverOpen && acctPopoverEl) {
            acctPopoverEl.hidden = true;
          }
        }, 150);
      }
    }

    function toggleAccountSwitcher() {
      if (acctPopoverOpen) closeAccountSwitcher(false);
      else openAccountSwitcher();
    }

    function syncHostLedger(force = false) {
      if (!doc || isDestroyed() || !getEnabled() || hasHostConflict(doc)) return Promise.resolve(null);
      if (hostSyncPromise && !force) return hostSyncPromise;
      const method = force ? 'gcp.syncUsage' : 'state.get';
      const p = Promise.resolve()
        .then(() => rpcCall(method, { accountKey: currentAccountKey() }))
        .then((res) => {
          if (!res || res.error || isDestroyed()) return null;
          hostState = {
            settings: res.settings || hostState.settings,
            onboardingIsGcpTos:
              typeof res.onboardingIsGcpTos === 'boolean' ? res.onboardingIsGcpTos : hostState.onboardingIsGcpTos,
            gcpSnapshot: res.gcpSnapshot || hostState.gcpSnapshot,
          };
          if (res.accounts && Array.isArray(res.accounts.accounts)) {
            accountsState = res.accounts;
            if (acctPopoverOpen) {
              renderAccountPopover();
              positionAccountPopover();
            }
          }
          renderDualArcs();
          if (popoverOpen && !calibrationOpen) {
            updatePopoverContent();
            positionPopover();
          }
          return hostState;
        })
        .catch(() => null)
        .finally(() => {
          if (hostSyncPromise === p) hostSyncPromise = null;
        });
      hostSyncPromise = p;
      return p;
    }

    function refreshQuota(force = false) {
      if (!doc || isDestroyed() || !getEnabled() || hasHostConflict(doc)) return Promise.resolve(null);
      const mode = activeMode();
      if (mode === 'gcp') {
        return syncHostLedger(force);
      }

      const isForce = Boolean(force);
      const now = Date.now();
      if (isForce && lastForceAtMs && now - lastForceAtMs < FORCE_MIN_GAP_MS) {
        // Schedule a trailing refresh when cooldown expires instead of silently dropping the turn update.
        if (!deferredForceTimer) {
          const waitMs = Math.max(150, FORCE_MIN_GAP_MS - (now - lastForceAtMs) + 50);
          deferredForceTimer = setTimeout(() => {
            deferredForceTimer = 0;
            if (!isDestroyed() && getEnabled() && !hasHostConflict(doc)) {
              void refreshQuota(true);
            }
          }, waitMs);
        }
        return inFlightPromise || Promise.resolve(quotaState);
      }
      if (inFlightPromise && !isForce) return inFlightPromise;

      const svc = getService() || findHostService(doc);
      if (!svc || typeof svc.retrieveUserQuotaSummary !== 'function') {
        return Promise.resolve(null);
      }

      if (isForce) clearDeferredForceTimer();
      const seq = ++quotaReqSeq;
      quotaState.loading = true;
      const req = Promise.resolve()
        .then(() => svc.retrieveUserQuotaSummary(isForce ? { forceRefresh: true } : {}))
        .then((reply) => {
          if (isDestroyed() || seq !== quotaReqSeq) return null;
          const parsed = extractGeminiQuota(reply);
          const allGroups = extractAllQuotaGroups(reply);
          if (allGroups.length > 0) lastQuotaGroups = allGroups;
          const finishedAt = Date.now();
          quotaState = {
            available: parsed.available,
            fiveHour: parsed.fiveHour,
            weekly: parsed.weekly,
            fetchedAtMs: finishedAt,
            loading: false,
            error: false,
          };
          if (isForce) lastForceAtMs = finishedAt;
          renderDualArcs();
          if (popoverOpen && !calibrationOpen) {
            updatePopoverContent();
            positionPopover();
          }
          if (acctPopoverOpen) {
            renderAccountPopover();
            positionAccountPopover();
          }
          void syncActiveAccountWithHost(allGroups);
          return quotaState;
        })
        .catch(() => {
          if (seq !== quotaReqSeq) return null;
          quotaState.loading = false;
          quotaState.error = true;
          if (popoverOpen && !calibrationOpen) {
            updatePopoverContent();
          }
          return null;
        })
        .finally(() => {
          if (inFlightPromise === req) inFlightPromise = null;
        });

      inFlightPromise = req;
      return req;
    }

    function quotaSnapSig(mode = activeMode()) {
      if (mode === 'gcp') {
        const s = hostState.gcpSnapshot;
        return s ? `${s.currentRemainingUsd}:${s.totalRemainingUsd}:${s.requestCount ?? 0}` : '';
      }
      return `${quotaState.fiveHour?.fraction ?? ''}:${quotaState.weekly?.fraction ?? ''}:${quotaState.fiveHour?.resetTimeMs ?? ''}:${quotaState.weekly?.resetTimeMs ?? ''}`;
    }

    function onTurnFinished() {
      if (isDestroyed() || !getEnabled() || hasHostConflict(doc)) return;
      clearTurnTimer();
      const prevSig = quotaSnapSig(activeMode());
      turnRefreshTimer = setTimeout(() => {
        turnRefreshTimer = 0;
        if (isDestroyed() || !getEnabled() || hasHostConflict(doc)) return;
        const p = refreshQuota(true);
        void Promise.resolve(p).then(() => {
          if (isDestroyed() || !getEnabled() || hasHostConflict(doc)) return;
          if (quotaSnapSig(activeMode()) === prevSig && !turnSettleTimer) {
            turnSettleTimer = setTimeout(() => {
              turnSettleTimer = 0;
              if (!isDestroyed() && getEnabled() && !hasHostConflict(doc)) {
                void refreshQuota(true);
              }
            }, TURN_SETTLE_DELAY_MS);
          }
        });
      }, TURN_REFRESH_DELAY_MS);
    }

    function buildCard() {
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = CARD_CLASS;
      btn.setAttribute('data-testid', CARD_TESTID);
      markNoTr(btn);

      const avatar = doc.createElement('span');
      avatar.className = 'ag-cmp-avatar';
      avatar.setAttribute('aria-hidden', 'true');

      const body = doc.createElement('span');
      body.className = 'ag-cmp-body';

      const head = doc.createElement('span');
      head.className = 'ag-cmp-head';
      const name = doc.createElement('span');
      name.className = 'ag-cmp-name';
      const tier = doc.createElement('span');
      tier.className = 'ag-cmp-tier';
      tier.hidden = true;
      head.appendChild(name);
      head.appendChild(tier);

      const email = doc.createElement('span');
      email.className = 'ag-cmp-email';
      email.hidden = true;

      body.appendChild(head);
      body.appendChild(email);

      const quota = doc.createElement('span');
      quota.className = 'ag-cmp-quota';
      quota.setAttribute('data-testid', QUOTA_TESTID);
      quota.setAttribute('title', '');
      const svgRefs = buildQuotaSvg(doc);
      quota.appendChild(svgRefs.svg);

      quota.addEventListener('mouseenter', (ev) => {
        if (acctPopoverOpen) return;
        const zone = resolveQuotaFocusZone(ev?.clientY, quota.getBoundingClientRect?.());
        setQuotaFocus(zone);
        openPopover();
        if (activeMode() === 'gcp') {
          void syncHostLedger(true);
          return;
        }
        const now = Date.now();
        const resetPassed =
          (Number.isFinite(quotaState.fiveHour?.resetTimeMs) && now >= quotaState.fiveHour.resetTimeMs) ||
          (Number.isFinite(quotaState.weekly?.resetTimeMs) && now >= quotaState.weekly.resetTimeMs);
        if (quotaState.fetchedAtMs === 0 || resetPassed || now - quotaState.fetchedAtMs >= HOVER_STALE_MS) {
          void refreshQuota(true);
        }
      });

      quota.addEventListener('mousemove', (ev) => {
        if (acctPopoverOpen) return;
        const zone = resolveQuotaFocusZone(ev?.clientY, quota.getBoundingClientRect?.());
        if (zone !== focusedArc) setQuotaFocus(zone);
      });

      quota.addEventListener('mouseleave', () => {
        if (acctPopoverOpen) return;
        setQuotaFocus('');
        if (!calibrationOpen) closePopover(false);
      });

      quota.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        closeAccountSwitcher(true);
        if (activeMode() === 'gcp') {
          if (popoverOpen) openCalibrationForm();
          else openPopover();
        } else {
          openPopover();
        }
      });

      btn.appendChild(avatar);
      btn.appendChild(body);
      btn.appendChild(quota);

      btn.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        toggleAccountSwitcher();
      });

      cardEl = btn;
      avatarBoxEl = avatar;
      nameEl = name;
      tierEl = tier;
      emailEl = email;
      quotaEl = quota;
      arcTopEl = svgRefs.arcTop;
      arcBotEl = svgRefs.arcBot;
      return btn;
    }

    function renderAvatar(profile) {
      if (!avatarBoxEl) return;
      const activeUrl = profile.avatarUrl && profile.avatarUrl !== failedAvatarUrl ? profile.avatarUrl : '';
      const initial = getInitial(profile.name, profile.email);
      const sig = `${activeUrl}\x1f${initial}`;
      if (sig === lastAvatarSig) return;
      lastAvatarSig = sig;

      avatarBoxEl.textContent = '';
      if (activeUrl) {
        const img = doc.createElement('img');
        img.className = 'ag-cmp-avatar-img';
        img.alt = '';
        img.referrerPolicy = 'no-referrer';
        img.setAttribute('referrerpolicy', 'no-referrer');
        img.onerror = () => {
          failedAvatarUrl = activeUrl;
          lastAvatarSig = '';
          renderAvatar(profile);
        };
        img.src = activeUrl;
        avatarBoxEl.appendChild(img);
      } else {
        const fb = doc.createElement('span');
        fb.className = 'ag-cmp-avatar-fallback';
        fb.textContent = initial;
        avatarBoxEl.appendChild(fb);
      }
    }

    function unmountCard() {
      try {
        closePopover(true);
      } catch {}
      try {
        closeAccountSwitcher(true);
      } catch {}
      setRootActiveAttr(false);
      cardEl?.remove?.();
      cleanupStaleNodes(`[data-testid="${CARD_TESTID}"]`, null);
      cardEl = null;
      avatarBoxEl = null;
      nameEl = null;
      tierEl = null;
      emailEl = null;
      quotaEl = null;
      arcTopEl = null;
      arcBotEl = null;
      lastSig = '';
      lastAvatarSig = '';
      savedCardTitle = '';
    }

    function sync() {
      if (!doc || isDestroyed() || !getEnabled() || hostState.settings?.enabled === false || hasHostConflict(doc)) {
        if (cardEl || doc?.documentElement?.hasAttribute?.(CARD_ATTR)) {
          unmountCard();
        } else {
          cleanupStaleNodes(`[data-testid="${CARD_TESTID}"]`, null);
        }
        return false;
      }

      const settingsBtn = doc.querySelector?.(SETTINGS_BTN_SEL) || null;
      const parent = settingsBtn?.parentElement || null;
      if (!settingsBtn || !parent) {
        if (cardEl || doc?.documentElement?.hasAttribute?.(CARD_ATTR)) {
          unmountCard();
        } else {
          cleanupStaleNodes(`[data-testid="${CARD_TESTID}"]`, null);
        }
        return false;
      }
      lastSettingsBtn = settingsBtn;

      const profile = readUserProfile(getStore(), doc);
      if (!profile.name && !profile.email) {
        if (cardEl || doc?.documentElement?.hasAttribute?.(CARD_ATTR)) {
          unmountCard();
        } else {
          cleanupStaleNodes(`[data-testid="${CARD_TESTID}"]`, null);
        }
        return false;
      }

      const acctKey = currentAccountKey(profile);
      if (acctKey !== lastAccountKeySynced) {
        lastAccountKeySynced = acctKey;
        void syncHostLedger(false);
      }

      if (profile.email && initialSyncTriggeredForEmail !== acctKey) {
        const alreadyKnown = (accountsState?.accounts || []).some(
          (a) => a.email?.toLowerCase() === profile.email.toLowerCase(),
        );
        if (!alreadyKnown || accountsState?.activeId === '') {
          initialSyncTriggeredForEmail = acctKey;
          void syncActiveAccountWithHost();
        }
      }

      const mode = activeMode(profile);
      const badgeLabel = profile.tier.label || (mode === 'gcp' ? 'GCP' : '');
      const badgeFamily = profile.tier.label ? profile.tier.family : mode === 'gcp' ? 'gcp' : 'none';
      const settingsLabel = getText().settings || 'Settings';

      const isMountedInPlace = Boolean(
        cardEl &&
          cardEl.isConnected &&
          cardEl.parentElement === parent &&
          cardEl.nextElementSibling === settingsBtn,
      );

      const sig = [
        profile.name,
        profile.email,
        profile.avatarUrl,
        failedAvatarUrl === profile.avatarUrl ? 'err' : 'ok',
        badgeLabel,
        badgeFamily,
        mode,
        settingsLabel,
      ].join('\x1f');

      if (
        isMountedInPlace &&
        sig === lastSig &&
        doc.getElementById?.(STYLE_ID) &&
        doc.documentElement?.getAttribute?.(CARD_ATTR) === '1'
      ) {
        cleanupStaleNodes(`[data-testid="${CARD_TESTID}"]`, cardEl);
        if (mode === 'subscription' && quotaState.fetchedAtMs === 0 && !quotaState.loading) {
          void refreshQuota(false);
        }
        return true;
      }

      ensureStyleElement();
      if (!cardEl) buildCard();
      cleanupStaleNodes(`[data-testid="${CARD_TESTID}"]`, cardEl);
      if (cardEl.parentElement !== parent || cardEl.nextElementSibling !== settingsBtn) {
        parent.insertBefore(cardEl, settingsBtn);
      }

      const displayTitle = profile.name || profile.email;
      if (nameEl.textContent !== displayTitle) nameEl.textContent = displayTitle;

      if (badgeLabel) {
        tierEl.hidden = false;
        if (tierEl.textContent !== badgeLabel) tierEl.textContent = badgeLabel;
        setAttrIfChanged(tierEl, 'data-tier', badgeFamily);
      } else {
        tierEl.hidden = true;
        tierEl.textContent = '';
        tierEl.removeAttribute?.('data-tier');
      }

      if (profile.email) {
        emailEl.hidden = false;
        if (emailEl.textContent !== profile.email) emailEl.textContent = profile.email;
      } else {
        emailEl.hidden = true;
        emailEl.textContent = '';
      }

      const ariaParts = [displayTitle];
      if (badgeLabel) ariaParts.push(badgeLabel);
      if (profile.email) ariaParts.push(profile.email);
      ariaParts.push(settingsLabel);
      setAttrIfChanged(cardEl, 'aria-label', ariaParts.join(' - '));

      const titleLines = [
        badgeLabel ? `${displayTitle} (${badgeLabel})` : displayTitle,
        profile.email || '',
        settingsLabel,
      ].filter(Boolean);
      if (!popoverOpen && !acctPopoverOpen) setAttrIfChanged(cardEl, 'title', titleLines.join('\n'));
      else savedCardTitle = titleLines.join('\n');

      renderAvatar(profile);
      renderDualArcs();
      setRootActiveAttr(true);
      lastSig = sig;

      if (mode === 'subscription' && quotaState.fetchedAtMs === 0 && !quotaState.loading) {
        void refreshQuota(false);
      }
      return true;
    }

    function onDocPointerDown(ev) {
      const t = ev?.target;
      if (popoverOpen && popoverEl && !popoverEl.contains?.(t) && !quotaEl?.contains?.(t)) {
        closePopover(true);
      }
      if (acctPopoverOpen && acctPopoverEl && !acctPopoverEl.contains?.(t) && !cardEl?.contains?.(t)) {
        closeAccountSwitcher(true);
      }
    }

    function onDocKeyDown(ev) {
      if (ev?.key === 'Escape') {
        if (popoverOpen) closePopover(true);
        if (acctPopoverOpen) closeAccountSwitcher(true);
      }
    }

    if (doc?.addEventListener) {
      doc.addEventListener('pointerdown', onDocPointerDown, true);
      doc.addEventListener('keydown', onDocKeyDown, true);
    }

    function destroy() {
      clearTurnTimer();
      clearDeferredForceTimer();
      clearHidePopTimer();
      clearHideAcctTimer();
      setQuotaFocus('');
      if (doc?.removeEventListener) {
        doc.removeEventListener('pointerdown', onDocPointerDown, true);
        doc.removeEventListener('keydown', onDocKeyDown, true);
      }
      unmountCard();
      popoverEl?.remove?.();
      popoverEl = null;
      popBodyEl = null;
      popTitleEl = null;
      popGearEl = null;
      acctPopoverEl?.remove?.();
      acctPopoverEl = null;
      acctBodyEl = null;
      cleanupStaleNodes(`[data-testid="${CARD_TESTID}"]`, null);
      cleanupStaleNodes(`[data-testid="${POPOVER_TESTID}"]`, null);
      cleanupStaleNodes(`[data-testid="${ACCT_POPOVER_TESTID}"]`, null);
      removeStyleElement();
      doc?.documentElement?.removeAttribute?.('data-ag-cmp-sidebar-collapsed');
      lastSettingsBtn = null;
      failedAvatarUrl = '';
      inFlightPromise = null;
      hostSyncPromise = null;
      lastForceAtMs = 0;
    }

    return {
      sync,
      refreshQuota,
      syncHostLedger,
      onTurnFinished,
      openCalibration: openCalibrationForm,
      openAccountSwitcher,
      closeAccountSwitcher,
      destroy,
      getDebugState: () => ({
        mounted: Boolean(cardEl && cardEl.isConnected),
        activeAttr: Boolean(doc?.documentElement?.hasAttribute?.(CARD_ATTR)),
        conflict: hasHostConflict(doc),
        mode: activeMode(),
        popoverOpen,
        acctPopoverOpen,
        calibrationOpen,
        quota: quotaState,
        accounts: accountsState,
        gcpSnapshot: hostState.gcpSnapshot,
      }),
    };
  }

  const api = {
    STYLE_ID,
    CARD_ATTR,
    CARD_CLASS,
    CARD_TESTID,
    QUOTA_TESTID,
    POPOVER_CLASS,
    POPOVER_TESTID,
    ACCT_POPOVER_CLASS,
    ACCT_POPOVER_TESTID,
    TOP_ARC_LEN,
    BOT_ARC_LEN,
    sanitizeAvatarUrl,
    parseSubscriptionTier,
    toResetMs,
    extractGeminiQuota,
    extractAllQuotaGroups,
    resolveAccountQuotaPair,
    resolveGcpFlagFromStatus,
    resolveEffectiveMode,
    quotaTone,
    resolveQuotaFocusZone,
    readUserProfile,
    hasHostConflict,
    createProfileCardController,
  };
  if (typeof module === 'object' && module.exports) module.exports = api;
  G.__agCompanionProfileCard = api;
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this);
