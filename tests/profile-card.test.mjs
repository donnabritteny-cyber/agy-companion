import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import test from 'node:test';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const sandbox = { globalThis: {}, setTimeout, clearTimeout };
sandbox.globalThis = sandbox;
vm.runInNewContext(readFileSync(resolve(ROOT, 'src', 'renderer', 'i18n.js'), 'utf8'), sandbox);
vm.runInNewContext(readFileSync(resolve(ROOT, 'src', 'renderer', 'profile-card.js'), 'utf8'), sandbox);

const i18n = sandbox.__agCompanionI18n;
const card = sandbox.__agCompanionProfileCard;

test('extractGeminiQuota separates 5h and weekly buckets cleanly', () => {
  const parsed = card.extractGeminiQuota({
    response: {
      groups: [
        {
          displayName: 'Claude 5.5',
          buckets: [{ bucketId: 'claude-5h', remainingFraction: 0.2 }],
        },
        {
          displayName: 'Gemini',
          buckets: [
            { bucketId: 'gemini-5h', remainingFraction: 0.72, resetTime: '2026-11-29T16:00:00Z' },
            { bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.45, resetTime: { seconds: 1796000000 } },
          ],
        },
      ],
    },
  });
  assert.equal(parsed.available, true);
  assert.equal(parsed.fiveHour.fraction, 0.72);
  assert.equal(parsed.weekly.fraction, 0.45);
});

test('resolveEffectiveMode honors auto usesGcpTos, team tier, and manual overrides', () => {
  assert.equal(card.resolveEffectiveMode('auto', true, false), 'gcp');
  assert.equal(card.resolveEffectiveMode('auto', false, true), 'gcp');
  assert.equal(card.resolveEffectiveMode('auto', false, false), 'subscription');
  assert.equal(card.resolveEffectiveMode('auto', { tier: { family: 'team' }, usesGcpTos: false }, false), 'gcp');
  assert.equal(card.resolveEffectiveMode('auto', { tier: { family: 'pro' }, usesGcpTos: false }, false), 'subscription');
  assert.equal(card.resolveEffectiveMode('subscription', true, true), 'subscription');
  assert.equal(card.resolveEffectiveMode('gcp', false, false), 'gcp');
});

test('resolveLanguage follows host localization before html[lang]', () => {
  const docEn = { documentElement: { lang: 'en', getAttribute: () => null } };
  const winZh = {
    __agyInitialSettings: { enabled: true, language: 'zh-CN' },
    __agyLocalization: { language: 'zh-CN' },
    navigator: { language: 'en-US' },
  };
  assert.equal(i18n.resolveLanguage('auto', docEn, winZh), 'zh-CN');

  const winEn = {
    __agyInitialSettings: { enabled: false, language: 'zh-CN' },
    __agyLocalization: { language: 'zh-CN' },
    navigator: { language: 'zh-CN' },
  };
  assert.equal(i18n.resolveLanguage('auto', docEn, winEn), 'en');
});

test('parseSubscriptionTier, quotaTone, and formatResetCountdown behave accurately', () => {
  assert.deepEqual({ ...card.parseSubscriptionTier({ name: 'Google AI Ultra' }) }, { label: 'Ultra', family: 'ultra' });
  assert.deepEqual({ ...card.parseSubscriptionTier({ id: 'g1-pro-tier' }) }, { label: 'Pro', family: 'pro' });
  assert.equal(card.quotaTone(0.03), 'crit');
  assert.equal(card.quotaTone(0.1), 'warn');
  assert.equal(card.quotaTone(0.5), 'normal');

  const now = 1_700_000_000_000;
  assert.equal(i18n.formatResetCountdown(now + 90 * 60_000, now, 'en'), 'Resets in 1h 30m');
  assert.equal(i18n.formatResetCountdown(now + 90 * 60_000, now, 'zh-CN'), '1 小时 30 分钟后重置');
});

test('hasHostConflict yields to agy-powertools switcher and legacy obsidian-prism card', () => {
  const makeFakeDoc = ({ attr = false, switcher = false, legacy = false } = {}) => ({
    documentElement: {
      hasAttribute: (name) => attr && name === 'data-agy-account-switcher',
    },
    querySelector: (sel) => {
      if (switcher && sel === '[data-testid="agy-account-switcher-trigger"]') return {};
      if (legacy && sel === '[data-testid="ag-prism-sidebar-profile-card"]') return {};
      return null;
    },
  });

  assert.equal(card.hasHostConflict(makeFakeDoc()), false);
  assert.equal(card.hasHostConflict(makeFakeDoc({ attr: true })), true);
  assert.equal(card.hasHostConflict(makeFakeDoc({ switcher: true })), true);
  assert.equal(card.hasHostConflict(makeFakeDoc({ legacy: true })), true);
});

test('refreshQuota(true) schedules a trailing refresh inside the cooldown instead of dropping it', async () => {
  let nowMs = 100_000;
  let nextTimerId = 1;
  const scheduled = [];

  class FakeDate extends Date {
    constructor(...args) {
      super(...(args.length ? args : [nowMs]));
    }
    static now() {
      return nowMs;
    }
  }

  const timerBox = {
    globalThis: {},
    Date: FakeDate,
    setTimeout(fn, delay) {
      const entry = { id: nextTimerId++, fn, delay, cleared: false };
      scheduled.push(entry);
      return entry.id;
    },
    clearTimeout(id) {
      const found = scheduled.find((t) => t.id === id);
      if (found) found.cleared = true;
    },
  };
  timerBox.globalThis = timerBox;
  vm.runInNewContext(readFileSync(resolve(ROOT, 'src', 'renderer', 'i18n.js'), 'utf8'), timerBox);
  vm.runInNewContext(readFileSync(resolve(ROOT, 'src', 'renderer', 'profile-card.js'), 'utf8'), timerBox);

  let rpcCalls = 0;
  const fakeDoc = {
    documentElement: { hasAttribute: () => false },
    querySelector: () => null,
    getElementById: () => null,
  };
  const fakeSvc = {
    async retrieveUserQuotaSummary() {
      rpcCalls++;
      return {
        response: {
          groups: [
            {
              displayName: 'Gemini',
              buckets: [
                { bucketId: 'gemini-5h', remainingFraction: Math.max(0, 1 - rpcCalls * 0.1) },
                { bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.8 },
              ],
            },
          ],
        },
      };
    },
  };

  const ctl = timerBox.__agCompanionProfileCard.createProfileCardController({
    doc: fakeDoc,
    win: {},
    isDestroyed: () => false,
    getEnabled: () => true,
    getStore: () => null,
    getService: () => fakeSvc,
    getCssText: () => '',
    rpcCall: async () => null,
    initialHostState: { settings: { quotaMode: 'subscription' } },
  });

  await ctl.refreshQuota(true);
  assert.equal(rpcCalls, 1);

  nowMs = 102_000;
  await ctl.refreshQuota(true);
  assert.equal(rpcCalls, 1);
  const activeTimers = scheduled.filter((t) => !t.cleared);
  assert.equal(activeTimers.length, 1);
  assert.ok(activeTimers[0].delay >= 500 && activeTimers[0].delay <= 700);

  nowMs = 102_600;
  activeTimers[0].fn();
  await new Promise((r) => setImmediate(r));
  assert.equal(rpcCalls, 2);
  ctl.destroy();
});

test('bootstrap tracks running summaries across conversations and ignores stale notFullyIdle on terminal turns', () => {
  let state = {
    conversation: { convoState: { type: 'active', cascadeId: 'conv-a' } },
    trajectorySummaries: {
      summaries: {
        'conv-a': { status: 1, terminationReason: 2, notFullyIdle: true },
        'conv-b': { status: 2 },
      },
    },
  };
  const listeners = [];
  const fakeStore = {
    getState: () => state,
    subscribe: (fn) => {
      listeners.push(fn);
      return () => {};
    },
  };
  const settingsBtn = {
    __reactFiber$test: {
      memoizedProps: { store: fakeStore },
      dependencies: null,
      return: null,
    },
  };
  const fakeDoc = {
    hidden: false,
    documentElement: { setAttribute: () => {}, removeAttribute: () => {} },
    querySelector: (sel) => (sel === '[data-testid="settings-button"]' ? settingsBtn : null),
    querySelectorAll: () => [],
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  let turnFinishedCount = 0;
  const bootBox = {
    globalThis: {},
    document: fakeDoc,
    setTimeout,
    clearTimeout,
    __agCompanionProfileCard: {
      createProfileCardController: () => ({
        sync: () => true,
        refreshQuota: async () => null,
        onTurnFinished: () => {
          turnFinishedCount++;
        },
        openCalibration: () => {},
        destroy: () => {},
        getDebugState: () => ({}),
      }),
    },
  };
  bootBox.globalThis = bootBox;
  vm.runInNewContext(readFileSync(resolve(ROOT, 'src', 'renderer', 'bootstrap.js'), 'utf8'), bootBox);

  const { isSummaryRunning, collectRunningIds } = bootBox.__agCompanion._testHelpers;
  assert.equal(isSummaryRunning({ status: 1, terminationReason: 2, notFullyIdle: true }), false);
  assert.equal(isSummaryRunning({ status: 1, terminationReason: 0, notFullyIdle: true }), true);
  assert.equal(isSummaryRunning({ status: 2 }), true);
  assert.deepEqual([...collectRunningIds(state)], ['conv-b']);

  // Background conversation conv-b completes with stale notFullyIdle while user views conv-a.
  state = {
    ...state,
    trajectorySummaries: {
      summaries: {
        'conv-a': { status: 1, terminationReason: 2, notFullyIdle: true },
        'conv-b': { status: 1, terminationReason: 2, notFullyIdle: true },
      },
    },
  };
  for (const fn of listeners) fn();
  assert.equal(turnFinishedCount, 1);

  // Active conversation conv-a starts and then finishes with stale notFullyIdle.
  state = {
    ...state,
    trajectorySummaries: {
      summaries: {
        'conv-a': { status: 2 },
        'conv-b': { status: 1, terminationReason: 2, notFullyIdle: true },
      },
    },
  };
  for (const fn of listeners) fn();
  assert.equal(turnFinishedCount, 1);

  state = {
    ...state,
    trajectorySummaries: {
      summaries: {
        'conv-a': { status: 1, terminationReason: 2, notFullyIdle: true },
        'conv-b': { status: 1, terminationReason: 2, notFullyIdle: true },
      },
    },
  };
  for (const fn of listeners) fn();
  assert.equal(turnFinishedCount, 2);

  bootBox.__agCompanion.dispose();
});

test('resolveQuotaFocusZone splits top and bottom arcs cleanly and styles match 24px optical avatar ring', () => {
  assert.equal(card.resolveQuotaFocusZone(100, { top: 100, height: 32 }), 'top');
  assert.equal(card.resolveQuotaFocusZone(114, { top: 100, height: 32 }), 'top');
  assert.equal(card.resolveQuotaFocusZone(116, { top: 100, height: 32 }), 'bottom');
  assert.equal(card.resolveQuotaFocusZone(132, { top: 100, height: 32 }), 'bottom');
  assert.equal(card.resolveQuotaFocusZone(50, null), 'top');
  assert.equal(card.resolveQuotaFocusZone(50, { top: 0, height: 0 }), 'top');

  const css = readFileSync(resolve(ROOT, 'src', 'renderer', 'styles.css'), 'utf8');
  assert.match(css, /\.ag-cmp-svg\s*\{[^}]*width:\s*24px;\s*height:\s*24px;/);
  assert.match(css, /\.ag-cmp-arc-group\s*\{[^}]*transform-box:\s*view-box;/);
  assert.match(css, /scale\(1\.085\)/);
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
});

test('quota ring renders 24px optical grouped arcs and syncs split-zone focus between ring and popover', () => {
  function makeEl(tagName) {
    const attrs = new Map();
    const listeners = new Map();
    const el = {
      tagName: tagName.toUpperCase(),
      id: '',
      className: '',
      textContent: '',
      hidden: false,
      style: {},
      children: [],
      parentElement: null,
      get isConnected() {
        let cur = el;
        while (cur.parentElement) cur = cur.parentElement;
        return cur === doc.documentElement || cur === doc.head || cur === doc.body || cur === parentBox;
      },
      get nextElementSibling() {
        if (!el.parentElement) return null;
        const idx = el.parentElement.children.indexOf(el);
        return idx >= 0 ? el.parentElement.children[idx + 1] || null : null;
      },
      setAttribute(k, v) {
        attrs.set(k, String(v));
        if (k === 'id') el.id = String(v);
        if (k === 'class') el.className = String(v);
      },
      getAttribute(k) {
        return attrs.has(k) ? attrs.get(k) : null;
      },
      hasAttribute(k) {
        return attrs.has(k);
      },
      removeAttribute(k) {
        attrs.delete(k);
      },
      appendChild(child) {
        if (child.parentElement) {
          const prevIdx = child.parentElement.children.indexOf(child);
          if (prevIdx >= 0) child.parentElement.children.splice(prevIdx, 1);
        }
        child.parentElement = el;
        el.children.push(child);
        return child;
      },
      insertBefore(newNode, refNode) {
        if (newNode.parentElement) {
          const prevIdx = newNode.parentElement.children.indexOf(newNode);
          if (prevIdx >= 0) newNode.parentElement.children.splice(prevIdx, 1);
        }
        newNode.parentElement = el;
        const idx = refNode ? el.children.indexOf(refNode) : -1;
        if (idx >= 0) el.children.splice(idx, 0, newNode);
        else el.children.push(newNode);
        return newNode;
      },
      remove() {
        if (el.parentElement) {
          const idx = el.parentElement.children.indexOf(el);
          if (idx >= 0) el.parentElement.children.splice(idx, 1);
          el.parentElement = null;
        }
      },
      contains(target) {
        if (target === el) return true;
        return el.children.some((c) => c.contains?.(target));
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      removeEventListener(type, fn) {
        const arr = listeners.get(type);
        if (arr) listeners.set(type, arr.filter((f) => f !== fn));
      },
      dispatchEvent(ev) {
        for (const fn of listeners.get(ev.type) || []) fn(ev);
      },
      querySelector(sel) {
        return findFirst(el, sel);
      },
      getBoundingClientRect() {
        return { top: 100, left: 10, width: 32, height: 32, bottom: 132, right: 42 };
      },
    };
    return el;
  }

  function matchesSel(el, sel) {
    if (sel.startsWith('[') && sel.endsWith(']')) {
      const inner = sel.slice(1, -1);
      const eqIdx = inner.indexOf('=');
      if (eqIdx < 0) return el.hasAttribute(inner);
      const key = inner.slice(0, eqIdx);
      const val = inner.slice(eqIdx + 1).replace(/^"|"$/g, '');
      return el.getAttribute(key) === val;
    }
    if (sel.startsWith('.')) return el.className.split(/\s+/).includes(sel.slice(1));
    if (sel.startsWith('#')) return el.id === sel.slice(1);
    return el.tagName.toLowerCase() === sel.toLowerCase();
  }

  function findFirst(root, sel) {
    for (const child of root.children) {
      if (matchesSel(child, sel)) return child;
      const nested = findFirst(child, sel);
      if (nested) return nested;
    }
    return null;
  }

  const doc = {
    documentElement: makeEl('html'),
    head: makeEl('head'),
    body: makeEl('body'),
    createElement: (tag) => makeEl(tag),
    createElementNS: (_ns, tag) => makeEl(tag),
    getElementById: (id) => findFirst(doc.head, `#${id}`) || findFirst(doc.body, `#${id}`),
    querySelector: (sel) => (sel === '[data-testid="settings-button"]' ? settingsBtn : findFirst(doc.body, sel)),
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  const parentBox = makeEl('div');
  const settingsBtn = makeEl('button');
  settingsBtn.setAttribute('data-testid', 'settings-button');
  parentBox.appendChild(settingsBtn);

  const fakeStore = {
    getState: () => ({ userStatus: { name: 'Tester', email: 'tester@example.com' } }),
  };

  const ctl = card.createProfileCardController({
    doc,
    win: { innerWidth: 1280, innerHeight: 800 },
    isDestroyed: () => false,
    getEnabled: () => true,
    getStore: () => fakeStore,
    getService: () => null,
    getCssText: () => '',
    rpcCall: async () => null,
    initialHostState: { settings: { mode: 'subscription', language: 'en' } },
  });

  assert.equal(ctl.sync(), true);
  const quotaEl = findFirst(parentBox, `[data-testid="${card.QUOTA_TESTID}"]`);
  assert.ok(quotaEl);

  const svgEl = quotaEl.children[0];
  assert.equal(svgEl.getAttribute('width'), '24');
  assert.equal(svgEl.getAttribute('height'), '24');
  assert.equal(svgEl.getAttribute('viewBox'), '1 1 22 22');
  assert.ok(findFirst(svgEl, '[data-arc-group="top"]'));
  assert.ok(findFirst(svgEl, '[data-arc-group="bottom"]'));

  // Hover upper zone -> top arc focus syncs to popover.
  quotaEl.dispatchEvent({ type: 'mouseenter', clientY: 106 });
  const popEl = findFirst(doc.body, `[data-testid="${card.POPOVER_TESTID}"]`);
  assert.ok(popEl);
  assert.equal(quotaEl.getAttribute('data-focus'), 'top');
  assert.equal(popEl.getAttribute('data-focus'), 'top');

  // Move pointer to lower zone -> switches smoothly to bottom arc focus.
  quotaEl.dispatchEvent({ type: 'mousemove', clientY: 124 });
  assert.equal(quotaEl.getAttribute('data-focus'), 'bottom');
  assert.equal(popEl.getAttribute('data-focus'), 'bottom');

  // Leaving clears focus on both ring and popover.
  quotaEl.dispatchEvent({ type: 'mouseleave' });
  assert.equal(quotaEl.getAttribute('data-focus'), null);
  assert.equal(popEl.getAttribute('data-focus'), null);

  ctl.destroy();
});

test('extractAllQuotaGroups and resolveAccountQuotaPair handle 5h, weekly, and inactive reset recovery', () => {
  const now = 1_700_000_000_000;
  const groups = card.extractAllQuotaGroups({
    response: {
      groups: [
        {
          displayName: 'Gemini',
          buckets: [
            { bucketId: 'gemini-5h', remainingFraction: 0.98, resetTime: now + 3600_000 },
            { bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.64, resetTime: now + 86_400_000 },
          ],
        },
        {
          displayName: 'Claude / GPT',
          buckets: [
            { bucketId: 'claude-5h', remainingFraction: 0.25, resetTime: now - 5_000 },
            { bucketId: 'claude-weekly', window: 'weekly', remainingFraction: 0.88, resetTime: now + 86_400_000 },
          ],
        },
      ],
    },
  });

  assert.equal(groups.length, 2);

  // Active account keeps raw fraction even if reset boundary just passed.
  const activePair5h = card.resolveAccountQuotaPair(groups, '5h', now, { isActive: true, syncedAtMs: now - 60_000 });
  assert.equal(activePair5h.gemini.fraction, 0.98);
  assert.equal(activePair5h.claude.fraction, 0.25);

  // Inactive account whose snapshot precedes an elapsed reset time recovers to 100%.
  const inactivePair5h = card.resolveAccountQuotaPair(groups, '5h', now, { isActive: false, syncedAtMs: now - 60_000 });
  assert.equal(inactivePair5h.gemini.fraction, 0.98);
  assert.equal(inactivePair5h.claude.fraction, 1);

  const inactiveWeekly = card.resolveAccountQuotaPair(groups, 'weekly', now, {
    isActive: false,
    syncedAtMs: now - 60_000,
  });
  assert.equal(inactiveWeekly.gemini.fraction, 0.64);
  assert.equal(inactiveWeekly.claude.fraction, 0.88);
});

test('clicking profile card opens refined account switcher with running-turn confirmation guard while keeping quota hover animation intact', async () => {
  function makeEl(tagName) {
    const attrs = new Map();
    const listeners = new Map();
    let _text = '';
    const el = {
      tagName: tagName.toUpperCase(),
      id: '',
      className: '',
      get textContent() {
        return _text;
      },
      set textContent(v) {
        _text = String(v ?? '');
        for (const c of el.children) c.parentElement = null;
        el.children.length = 0;
      },
      hidden: false,
      disabled: false,
      style: {},
      children: [],
      parentElement: null,
      get isConnected() {
        let cur = el;
        while (cur.parentElement) cur = cur.parentElement;
        return cur === doc.documentElement || cur === doc.head || cur === doc.body || cur === parentBox;
      },
      get nextElementSibling() {
        if (!el.parentElement) return null;
        const idx = el.parentElement.children.indexOf(el);
        return idx >= 0 ? el.parentElement.children[idx + 1] || null : null;
      },
      setAttribute(k, v) {
        attrs.set(k, String(v));
        if (k === 'id') el.id = String(v);
        if (k === 'class') el.className = String(v);
      },
      getAttribute(k) {
        return attrs.has(k) ? attrs.get(k) : null;
      },
      hasAttribute(k) {
        return attrs.has(k);
      },
      removeAttribute(k) {
        attrs.delete(k);
      },
      appendChild(child) {
        if (child.parentElement) {
          const prevIdx = child.parentElement.children.indexOf(child);
          if (prevIdx >= 0) child.parentElement.children.splice(prevIdx, 1);
        }
        child.parentElement = el;
        el.children.push(child);
        return child;
      },
      insertBefore(newNode, refNode) {
        if (newNode.parentElement) {
          const prevIdx = newNode.parentElement.children.indexOf(newNode);
          if (prevIdx >= 0) newNode.parentElement.children.splice(prevIdx, 1);
        }
        newNode.parentElement = el;
        const idx = refNode ? el.children.indexOf(refNode) : -1;
        if (idx >= 0) el.children.splice(idx, 0, newNode);
        else el.children.push(newNode);
        return newNode;
      },
      remove() {
        if (el.parentElement) {
          const idx = el.parentElement.children.indexOf(el);
          if (idx >= 0) el.parentElement.children.splice(idx, 1);
          el.parentElement = null;
        }
      },
      contains(target) {
        if (target === el) return true;
        return el.children.some((c) => c.contains?.(target));
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      removeEventListener(type, fn) {
        const arr = listeners.get(type);
        if (arr) listeners.set(type, arr.filter((f) => f !== fn));
      },
      dispatchEvent(ev) {
        const event = {
          preventDefault() {},
          stopPropagation() {},
          ...ev,
        };
        for (const fn of listeners.get(event.type) || []) fn(event);
      },
      click() {
        el.dispatchEvent({ type: 'click', target: el });
      },
      querySelector(sel) {
        return findFirst(el, sel);
      },
      getBoundingClientRect() {
        return { top: 680, left: 10, width: 240, height: 42, bottom: 722, right: 250 };
      },
    };
    return el;
  }

  function matchesSel(el, sel) {
    if (sel.startsWith('[') && sel.endsWith(']')) {
      const inner = sel.slice(1, -1);
      const eqIdx = inner.indexOf('=');
      if (eqIdx < 0) return el.hasAttribute(inner);
      const key = inner.slice(0, eqIdx);
      const val = inner.slice(eqIdx + 1).replace(/^"|"$/g, '');
      return el.getAttribute(key) === val;
    }
    if (sel.startsWith('.')) return el.className.split(/\s+/).includes(sel.slice(1));
    if (sel.startsWith('#')) return el.id === sel.slice(1);
    return el.tagName.toLowerCase() === sel.toLowerCase();
  }

  function findFirst(root, sel) {
    for (const child of root.children) {
      if (matchesSel(child, sel)) return child;
      const nested = findFirst(child, sel);
      if (nested) return nested;
    }
    return null;
  }

  const doc = {
    documentElement: makeEl('html'),
    head: makeEl('head'),
    body: makeEl('body'),
    createElement: (tag) => makeEl(tag),
    createElementNS: (_ns, tag) => makeEl(tag),
    getElementById: (id) => findFirst(doc.head, `#${id}`) || findFirst(doc.body, `#${id}`),
    querySelector: (sel) => (sel === '[data-testid="settings-button"]' ? settingsBtn : findFirst(doc.body, sel)),
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  let nativeSettingsClicks = 0;
  const parentBox = makeEl('div');
  const settingsBtn = makeEl('button');
  settingsBtn.setAttribute('data-testid', 'settings-button');
  settingsBtn.addEventListener('click', () => {
    nativeSettingsClicks++;
  });
  parentBox.appendChild(settingsBtn);

  const rpcCalls = [];
  let sampleAccounts = {
    activeId: 'acct-1',
    vaultSupported: true,
    accounts: [
      {
        id: 'acct-1',
        email: 'first@example.com',
        name: 'First',
        tier: { id: 'g1-pro', name: 'Google AI Pro' },
        hasCredential: true,
        syncedAtMs: Date.now(),
        groups: [
          {
            displayName: 'Gemini',
            buckets: [
              { bucketId: 'g-5h', window: '5h', remainingFraction: 0.98 },
              { bucketId: 'g-wk', window: 'weekly', remainingFraction: 0.85 },
            ],
          },
          {
            displayName: 'Claude / GPT',
            buckets: [{ bucketId: 'c-5h', window: '5h', remainingFraction: 1 }],
          },
        ],
      },
      {
        id: 'acct-2',
        email: 'second@example.com',
        name: 'Second',
        tier: { id: 'g1-pro', name: 'Google AI Pro' },
        hasCredential: true,
        syncedAtMs: Date.now() - 3600_000,
        groups: [
          {
            displayName: 'Gemini',
            buckets: [{ bucketId: 'g-5h', window: '5h', remainingFraction: 0.72 }],
          },
          {
            displayName: 'Claude / GPT',
            buckets: [{ bucketId: 'c-5h', window: '5h', remainingFraction: 0.9 }],
          },
        ],
      },
    ],
  };

  let turnActive = true;
  const ctl = card.createProfileCardController({
    doc,
    win: { innerWidth: 1280, innerHeight: 800 },
    isDestroyed: () => false,
    getEnabled: () => true,
    getStore: () => ({ getState: () => ({ userStatus: { name: 'First', email: 'first@example.com' } }) }),
    getService: () => null,
    hasRunningTurn: () => turnActive,
    getCssText: () => '',
    rpcCall: async (method, params) => {
      rpcCalls.push({ method, params });
      if (method === 'accounts.list' || method === 'accounts.syncActive') return sampleAccounts;
      if (method === 'accounts.switch') return { ok: true, relaunching: false, manualRestartRequired: true, ...sampleAccounts };
      if (method === 'accounts.remove') {
        sampleAccounts = {
          ...sampleAccounts,
          accounts: sampleAccounts.accounts.filter((a) => a.id !== params?.accountId),
        };
        return { ok: true, ...sampleAccounts };
      }
      return null;
    },
    initialHostState: {
      settings: { mode: 'subscription', language: 'zh-CN' },
      accounts: sampleAccounts,
    },
  });

  assert.equal(ctl.sync(), true);
  const cardEl = findFirst(parentBox, `[data-testid="${card.CARD_TESTID}"]`);
  const quotaEl = findFirst(parentBox, `[data-testid="${card.QUOTA_TESTID}"]`);
  assert.ok(cardEl);
  assert.ok(quotaEl);

  // 1. Dual-arc hover animation still fires when account switcher is closed.
  quotaEl.dispatchEvent({ type: 'mouseenter', clientY: 688 });
  assert.equal(quotaEl.getAttribute('data-focus'), 'top');
  quotaEl.dispatchEvent({ type: 'mouseleave' });
  assert.equal(quotaEl.getAttribute('data-focus'), null);

  // 2. Clicking the profile card opens the upgraded account switcher instead of native settings.
  cardEl.click();
  await new Promise((r) => setImmediate(r));
  assert.equal(nativeSettingsClicks, 0);
  const acctPop = findFirst(doc.body, `[data-testid="${card.ACCT_POPOVER_TESTID}"]`);
  assert.ok(acctPop);
  assert.equal(acctPop.getAttribute('role'), 'menu');
  assert.equal(acctPop.hidden, false);
  assert.equal(acctPop.getAttribute('data-open'), '1');

  // Verify Material 3 segmented groups, ringed Pro avatar, Hero tier pill, hairline meters, and inactive rows.
  const accountsGroup = findFirst(acctPop, '[data-group="accounts"]');
  const footerGroup = findFirst(acctPop, '[data-group="footer"]');
  assert.ok(accountsGroup);
  assert.ok(footerGroup);

  const heroCard = findFirst(acctPop, '.ag-cmp-acct-hero');
  assert.ok(heroCard);
  assert.equal(heroCard.getAttribute('data-acct-id'), 'acct-1');
  assert.equal(heroCard.getAttribute('data-active'), '1');
  assert.ok(findFirst(heroCard, '[data-ring="pro"]'));
  assert.ok(findFirst(heroCard, '.ag-cmp-acct-tier-pill'));
  assert.ok(findFirst(heroCard, '.ag-cmp-acct-meter'));
  assert.ok(findFirst(heroCard, '.ag-cmp-acct-mfill'));
  assert.equal(findFirst(acctPop, '[data-testid="ag-cmp-acct-collapse-btn"]'), null);
  assert.equal(findFirst(acctPop, '[data-testid="ag-cmp-acct-manage-btn"]'), null);

  const inactiveRow = findFirst(acctPop, '.ag-cmp-acct-row');
  assert.ok(inactiveRow);
  assert.equal(inactiveRow.getAttribute('data-acct-id'), 'acct-2');
  assert.ok(findFirst(inactiveRow, '.ag-cmp-acct-mline'));

  // Toggle between 5H and Weekly windows.
  const weeklyBtn = findFirst(acctPop, '[data-window="weekly"]');
  assert.ok(weeklyBtn);
  weeklyBtn.click();
  assert.equal(findFirst(acctPop, '[data-window="weekly"]').getAttribute('data-active'), '1');

  // Clicking an inactive account while a turn is active prompts inline confirmation before switching.
  const secondItem = findFirst(acctPop, '[data-acct-id="acct-2"]');
  assert.ok(secondItem);
  secondItem.click();
  assert.equal(rpcCalls.some((c) => c.method === 'accounts.switch'), false);
  const confirmBtn = findFirst(acctPop, '[data-testid="ag-cmp-acct-confirm-switch-btn"]');
  assert.ok(confirmBtn);

  // Confirming executes manual accounts.switch RPC.
  confirmBtn.click();
  await new Promise((r) => setImmediate(r));
  assert.equal(
    rpcCalls.some((c) => c.method === 'accounts.switch' && c.params?.accountId === 'acct-2'),
    true,
  );

  // Two-step hover-reveal remove directly on inactive row calls accounts.remove without switching.
  const rmBtn = findFirst(acctPop, '[data-testid="ag-cmp-acct-remove-btn"]');
  assert.ok(rmBtn);
  rmBtn.click();
  const rmConfirm = findFirst(acctPop, '[data-testid="ag-cmp-acct-remove-btn"]');
  assert.equal(rmConfirm.getAttribute('data-confirm'), '1');
  rmConfirm.click();
  await new Promise((r) => setImmediate(r));
  assert.equal(
    rpcCalls.some((c) => c.method === 'accounts.remove' && c.params?.accountId === 'acct-2'),
    true,
  );
  assert.equal(findFirst(acctPop, '.ag-cmp-acct-row'), null);

  // Clicking the Settings footer action closes switcher and forwards to native settings button.
  const settingsFooterBtn = findFirst(acctPop, '[data-testid="ag-cmp-acct-settings-btn"]');
  assert.ok(settingsFooterBtn);
  settingsFooterBtn.click();
  assert.equal(nativeSettingsClicks, 1);

  ctl.destroy();
});

test('sync and popovers automatically clean up orphaned duplicate DOM nodes from crashed hot-reloads', () => {
  function makeEl(tagName) {
    const attrs = new Map();
    const listeners = new Map();
    const el = {
      tagName: tagName.toUpperCase(),
      id: '',
      className: '',
      textContent: '',
      hidden: false,
      style: {},
      children: [],
      parentElement: null,
      get isConnected() {
        let cur = el;
        while (cur.parentElement) cur = cur.parentElement;
        return cur === doc.documentElement || cur === doc.head || cur === doc.body || cur === parentBox;
      },
      get nextElementSibling() {
        if (!el.parentElement) return null;
        const idx = el.parentElement.children.indexOf(el);
        return idx >= 0 ? el.parentElement.children[idx + 1] || null : null;
      },
      setAttribute(k, v) {
        attrs.set(k, String(v));
        if (k === 'id') el.id = String(v);
        if (k === 'class') el.className = String(v);
      },
      getAttribute(k) {
        return attrs.has(k) ? attrs.get(k) : null;
      },
      hasAttribute(k) {
        return attrs.has(k);
      },
      removeAttribute(k) {
        attrs.delete(k);
      },
      appendChild(child) {
        if (child.parentElement) {
          const prevIdx = child.parentElement.children.indexOf(child);
          if (prevIdx >= 0) child.parentElement.children.splice(prevIdx, 1);
        }
        child.parentElement = el;
        el.children.push(child);
        return child;
      },
      insertBefore(newNode, refNode) {
        if (newNode.parentElement) {
          const prevIdx = newNode.parentElement.children.indexOf(newNode);
          if (prevIdx >= 0) newNode.parentElement.children.splice(prevIdx, 1);
        }
        newNode.parentElement = el;
        const idx = refNode ? el.children.indexOf(refNode) : -1;
        if (idx >= 0) el.children.splice(idx, 0, newNode);
        else el.children.push(newNode);
        return newNode;
      },
      remove() {
        if (el.parentElement) {
          const idx = el.parentElement.children.indexOf(el);
          if (idx >= 0) el.parentElement.children.splice(idx, 1);
          el.parentElement = null;
        }
      },
      contains(target) {
        if (target === el) return true;
        return el.children.some((c) => c.contains?.(target));
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      removeEventListener(type, fn) {
        const arr = listeners.get(type);
        if (arr) listeners.set(type, arr.filter((f) => f !== fn));
      },
      dispatchEvent(ev) {
        for (const fn of listeners.get(ev.type) || []) fn(ev);
      },
      querySelector(sel) {
        return findFirst(el, sel);
      },
      getBoundingClientRect() {
        return { top: 680, left: 10, width: 240, height: 42, bottom: 722, right: 250 };
      },
    };
    return el;
  }

  function matchesSel(el, sel) {
    if (sel.startsWith('[') && sel.endsWith(']')) {
      const inner = sel.slice(1, -1);
      const eqIdx = inner.indexOf('=');
      if (eqIdx < 0) return el.hasAttribute(inner);
      const key = inner.slice(0, eqIdx);
      const val = inner.slice(eqIdx + 1).replace(/^"|"$/g, '');
      return el.getAttribute(key) === val;
    }
    if (sel.startsWith('.')) return el.className.split(/\s+/).includes(sel.slice(1));
    if (sel.startsWith('#')) return el.id === sel.slice(1);
    return el.tagName.toLowerCase() === sel.toLowerCase();
  }

  function findFirst(root, sel) {
    for (const child of root.children) {
      if (matchesSel(child, sel)) return child;
      const nested = findFirst(child, sel);
      if (nested) return nested;
    }
    return null;
  }

  function findAll(root, sel, out = []) {
    for (const child of root.children) {
      if (matchesSel(child, sel)) out.push(child);
      findAll(child, sel, out);
    }
    return out;
  }

  const doc = {
    documentElement: makeEl('html'),
    head: makeEl('head'),
    body: makeEl('body'),
    createElement: (tag) => makeEl(tag),
    createElementNS: (_ns, tag) => makeEl(tag),
    getElementById: (id) => findFirst(doc.head, `#${id}`) || findFirst(doc.body, `#${id}`),
    querySelector: (sel) => (sel === '[data-testid="settings-button"]' ? settingsBtn : findFirst(doc.body, sel)),
    querySelectorAll: (sel) => findAll(doc.body, sel),
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  const parentBox = makeEl('div');
  const settingsBtn = makeEl('button');
  settingsBtn.setAttribute('data-testid', 'settings-button');

  // Pre-seed orphaned profile card & popovers before mounting controller.
  const orphanCard = makeEl('button');
  orphanCard.setAttribute('data-testid', card.CARD_TESTID);
  parentBox.appendChild(orphanCard);
  parentBox.appendChild(settingsBtn);
  doc.body.appendChild(parentBox);

  const orphanQuotaPop = makeEl('div');
  orphanQuotaPop.setAttribute('data-testid', card.POPOVER_TESTID);
  doc.body.appendChild(orphanQuotaPop);

  const orphanAcctPop = makeEl('div');
  orphanAcctPop.setAttribute('data-testid', card.ACCT_POPOVER_TESTID);
  doc.body.appendChild(orphanAcctPop);

  const ctl = card.createProfileCardController({
    doc,
    win: { innerWidth: 1280, innerHeight: 800 },
    isDestroyed: () => false,
    getEnabled: () => true,
    getStore: () => ({ getState: () => ({ userStatus: { name: 'Tester', email: 'tester@example.com' } }) }),
    getService: () => null,
    getCssText: () => '',
    rpcCall: async () => null,
    initialHostState: { settings: { mode: 'subscription', language: 'zh-CN' } },
  });

  // First sync deduplicates the orphaned card cleanly; cached sync keeps it deduplicated.
  assert.equal(ctl.sync(), true);
  assert.equal(doc.querySelectorAll(`[data-testid="${card.CARD_TESTID}"]`).length, 1);
  assert.equal(ctl.sync(), true);
  assert.equal(doc.querySelectorAll(`[data-testid="${card.CARD_TESTID}"]`).length, 1);

  // External card removal must be recovered cleanly on next sync even when profile signature is unchanged.
  doc.querySelector(`[data-testid="${card.CARD_TESTID}"]`).remove();
  assert.equal(doc.querySelectorAll(`[data-testid="${card.CARD_TESTID}"]`).length, 0);
  assert.equal(ctl.sync(), true);
  assert.equal(doc.querySelectorAll(`[data-testid="${card.CARD_TESTID}"]`).length, 1);
  assert.equal(doc.documentElement.getAttribute(card.CARD_ATTR), '1');

  // Opening popovers deduplicates any pre-existing orphaned popovers.
  const quotaEl = findFirst(parentBox, `[data-testid="${card.QUOTA_TESTID}"]`);
  quotaEl.dispatchEvent({ type: 'mouseenter', clientY: 688 });
  assert.equal(doc.querySelectorAll(`[data-testid="${card.POPOVER_TESTID}"]`).length, 1);

  ctl.openAccountSwitcher();
  assert.equal(doc.querySelectorAll(`[data-testid="${card.ACCT_POPOVER_TESTID}"]`).length, 1);

  // Teardown sweeps all card and popover nodes.
  ctl.destroy();
  assert.equal(doc.querySelectorAll(`[data-testid="${card.CARD_TESTID}"]`).length, 0);
  assert.equal(doc.querySelectorAll(`[data-testid="${card.POPOVER_TESTID}"]`).length, 0);
  assert.equal(doc.querySelectorAll(`[data-testid="${card.ACCT_POPOVER_TESTID}"]`).length, 0);
});

test('onTurnFinished schedules a single trailing settle retry only when Subscription quota is still unchanged', async () => {
  let nowMs = 200_000;
  let nextTimerId = 1;
  const scheduled = [];

  class FakeDate extends Date {
    constructor(...args) {
      super(...(args.length ? args : [nowMs]));
    }
    static now() {
      return nowMs;
    }
  }

  const box = {
    globalThis: {},
    Date: FakeDate,
    setTimeout(fn, delay) {
      const entry = { id: nextTimerId++, fn, delay, cleared: false };
      scheduled.push(entry);
      return entry.id;
    },
    clearTimeout(id) {
      const found = scheduled.find((t) => t.id === id);
      if (found) found.cleared = true;
    },
  };
  box.globalThis = box;
  vm.runInNewContext(readFileSync(resolve(ROOT, 'src', 'renderer', 'i18n.js'), 'utf8'), box);
  vm.runInNewContext(readFileSync(resolve(ROOT, 'src', 'renderer', 'profile-card.js'), 'utf8'), box);

  const responses = [0.8, 0.8, 0.72, 0.65];
  let idx = 0;
  const fakeDoc = {
    documentElement: { hasAttribute: () => false },
    querySelector: () => null,
    getElementById: () => null,
  };
  const fakeSvc = {
    async retrieveUserQuotaSummary() {
      const frac = responses[Math.min(idx++, responses.length - 1)];
      return {
        response: {
          groups: [
            {
              displayName: 'Gemini',
              buckets: [
                { bucketId: 'gemini-5h', remainingFraction: frac },
                { bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.9 },
              ],
            },
          ],
        },
      };
    },
  };

  const ctl = box.__agCompanionProfileCard.createProfileCardController({
    doc: fakeDoc,
    win: {},
    isDestroyed: () => false,
    getEnabled: () => true,
    getStore: () => null,
    getService: () => fakeSvc,
    getCssText: () => '',
    rpcCall: async () => null,
    initialHostState: { settings: { quotaMode: 'subscription' } },
  });

  // Initial mount fetch establishes 0.8.
  await ctl.refreshQuota(false);
  assert.equal(ctl.getDebugState().quota.fiveHour.fraction, 0.8);

  // Turn ends: 1200ms fetch still returns stale 0.8 -> schedules one 3500ms settle retry.
  ctl.onTurnFinished();
  const firstTimer = scheduled.find((t) => !t.cleared && t.delay === 1200);
  assert.ok(firstTimer);
  nowMs += 1200;
  firstTimer.cleared = true;
  firstTimer.fn();
  await new Promise((r) => setImmediate(r));
  assert.equal(ctl.getDebugState().quota.fiveHour.fraction, 0.8);

  const settleTimer = scheduled.find((t) => !t.cleared && t.delay === 3500);
  assert.ok(settleTimer);
  nowMs += 3500;
  settleTimer.cleared = true;
  settleTimer.fn();
  await new Promise((r) => setImmediate(r));
  assert.equal(ctl.getDebugState().quota.fiveHour.fraction, 0.72);
  assert.equal(scheduled.filter((t) => !t.cleared).length, 0);

  // When first post-turn fetch already reflects changed quota (0.65), no settle retry is needed.
  nowMs += 4000;
  ctl.onTurnFinished();
  const secondTurnTimer = scheduled.find((t) => !t.cleared && t.delay === 1200);
  assert.ok(secondTurnTimer);
  nowMs += 1200;
  secondTurnTimer.cleared = true;
  secondTurnTimer.fn();
  await new Promise((r) => setImmediate(r));
  assert.equal(ctl.getDebugState().quota.fiveHour.fraction, 0.65);
  assert.equal(scheduled.filter((t) => !t.cleared).length, 0);
  ctl.destroy();
});

test('hovering dual-arc ring refreshes after 2.5s stale window and ignores out-of-order responses', async () => {
  let nowMs = 500_000;
  class FakeDate extends Date {
    constructor(...args) {
      super(...(args.length ? args : [nowMs]));
    }
    static now() {
      return nowMs;
    }
  }

  function makeEl(tagName) {
    const attrs = new Map();
    const listeners = new Map();
    const el = {
      tagName: tagName.toUpperCase(),
      id: '',
      className: '',
      textContent: '',
      hidden: false,
      style: {},
      children: [],
      parentElement: null,
      get isConnected() {
        let cur = this;
        while (cur.parentElement) cur = cur.parentElement;
        return cur === doc.body || cur === doc.head || cur === doc.documentElement;
      },
      appendChild(child) {
        child.parentElement = this;
        this.children.push(child);
        return child;
      },
      insertBefore(child, ref) {
        child.parentElement = this;
        const idx = ref ? this.children.indexOf(ref) : -1;
        if (idx >= 0) this.children.splice(idx, 0, child);
        else this.children.push(child);
        return child;
      },
      remove() {
        if (this.parentElement) {
          this.parentElement.children = this.parentElement.children.filter((c) => c !== this);
          this.parentElement = null;
        }
      },
      setAttribute(k, v) {
        attrs.set(k, String(v));
      },
      getAttribute(k) {
        return attrs.has(k) ? attrs.get(k) : null;
      },
      hasAttribute(k) {
        return attrs.has(k);
      },
      removeAttribute(k) {
        attrs.delete(k);
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      dispatchEvent(ev) {
        for (const fn of listeners.get(ev.type) || []) fn(ev);
      },
      closest() {
        return null;
      },
      getBoundingClientRect() {
        return { left: 190, top: 680, right: 220, bottom: 710, width: 30, height: 30 };
      },
    };
    return el;
  }

  function findFirst(root, pred) {
    for (const c of root.children) {
      if (pred(c)) return c;
      const hit = findFirst(c, pred);
      if (hit) return hit;
    }
    return null;
  }

  const box = {
    globalThis: {},
    Date: FakeDate,
    setTimeout,
    clearTimeout,
  };
  box.globalThis = box;
  vm.runInNewContext(readFileSync(resolve(ROOT, 'src', 'renderer', 'i18n.js'), 'utf8'), box);
  vm.runInNewContext(readFileSync(resolve(ROOT, 'src', 'renderer', 'profile-card.js'), 'utf8'), box);
  const card = box.__agCompanionProfileCard;

  const settingsBtn = makeEl('button');
  settingsBtn.setAttribute('data-testid', 'settings-button');
  const parentBox = makeEl('div');
  parentBox.appendChild(settingsBtn);

  const doc = {
    documentElement: makeEl('html'),
    head: makeEl('head'),
    body: makeEl('body'),
    createElement: (t) => makeEl(t),
    createElementNS: (_ns, t) => makeEl(t),
    getElementById: (id) => findFirst(doc.head, (n) => n.id === id) || findFirst(doc.body, (n) => n.id === id),
    querySelector: (sel) => {
      if (sel === '[data-testid="settings-button"]') return settingsBtn;
      if (sel === `[data-testid="${card.CARD_TESTID}"]`) return findFirst(doc.body, (n) => n.getAttribute('data-testid') === card.CARD_TESTID);
      if (sel === `[data-testid="${card.POPOVER_TESTID}"]`) return findFirst(doc.body, (n) => n.getAttribute('data-testid') === card.POPOVER_TESTID);
      return null;
    },
    querySelectorAll: () => [],
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  doc.body.appendChild(parentBox);

  const pendingResolvers = [];
  let rpcCount = 0;
  const fakeSvc = {
    retrieveUserQuotaSummary() {
      rpcCount++;
      return new Promise((res) => pendingResolvers.push(res));
    },
  };

  const ctl = card.createProfileCardController({
    doc,
    win: { innerWidth: 1280, innerHeight: 800 },
    isDestroyed: () => false,
    getEnabled: () => true,
    getStore: () => ({ getState: () => ({ userStatus: { name: 'Alex', email: 'alex@studio.dev' } }) }),
    getService: () => fakeSvc,
    getCssText: () => '',
    rpcCall: async () => null,
    initialHostState: { settings: { mode: 'subscription', language: 'en' } },
  });

  // Initial sync starts request #1 (resolve with 0.90).
  ctl.sync();
  await new Promise((r) => setImmediate(r));
  assert.equal(rpcCount, 1);
  pendingResolvers.shift()({
    response: { groups: [{ displayName: 'Gemini', buckets: [{ bucketId: 'g-5h', remainingFraction: 0.9 }] }] },
  });
  await new Promise((r) => setImmediate(r));
  assert.equal(ctl.getDebugState().quota.fiveHour.fraction, 0.9);

  const quotaEl = findFirst(parentBox, (n) => n.getAttribute('data-testid') === card.QUOTA_TESTID);
  assert.ok(quotaEl);

  // Hovering within < 2500ms does not trigger extra RPC.
  nowMs += 1500;
  quotaEl.dispatchEvent({ type: 'mouseenter', clientY: 684 });
  await new Promise((r) => setImmediate(r));
  assert.equal(rpcCount, 1);
  quotaEl.dispatchEvent({ type: 'mouseleave' });

  // Hovering after >= 2500ms immediately triggers force refresh #2.
  nowMs += 1100; // total 2600ms
  quotaEl.dispatchEvent({ type: 'mouseenter', clientY: 684 });
  await new Promise((r) => setImmediate(r));
  assert.equal(rpcCount, 2);
  const slowResolver = pendingResolvers.shift();

  // A newer request #3 fires later and resolves first with 0.60; stale slow #2 must NOT overwrite 0.60 with 0.85.
  nowMs += 2600;
  void ctl.refreshQuota(true);
  await new Promise((r) => setImmediate(r));
  assert.equal(rpcCount, 3);
  const fastResolver = pendingResolvers.shift();
  fastResolver({
    response: { groups: [{ displayName: 'Gemini', buckets: [{ bucketId: 'g-5h', remainingFraction: 0.6 }] }] },
  });
  await new Promise((r) => setImmediate(r));
  assert.equal(ctl.getDebugState().quota.fiveHour.fraction, 0.6);

  slowResolver({
    response: { groups: [{ displayName: 'Gemini', buckets: [{ bucketId: 'g-5h', remainingFraction: 0.85 }] }] },
  });
  await new Promise((r) => setImmediate(r));
  assert.equal(ctl.getDebugState().quota.fiveHour.fraction, 0.6);
  ctl.destroy();
});

test('Stop hook writes turn-finished marker and bootstrap notifyTurnFinished fires even when document is hidden', async () => {
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { recordTurnFinished } = await import('../scripts/on-stop.mjs');

  const dir = mkdtempSync(join(tmpdir(), 'ag-cmp-stop-'));
  try {
    const out = recordTurnFinished({ conversationId: 'conv-stop', terminationReason: 'NO_TOOL_CALL' }, dir, 123456789);
    assert.deepEqual(out, {});
    const marker = JSON.parse(readFileSync(join(dir, 'turn-finished.json'), 'utf8'));
    assert.equal(marker.finishedAtMs, 123456789);
    assert.equal(marker.conversationId, 'conv-stop');
    assert.equal(marker.terminationReason, 'NO_TOOL_CALL');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  let turnFinishedCount = 0;
  const bootBox = {
    globalThis: {},
    document: {
      hidden: true,
      documentElement: { setAttribute: () => {}, removeAttribute: () => {} },
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: () => {},
      removeEventListener: () => {},
    },
    setTimeout,
    clearTimeout,
    __agCompanionProfileCard: {
      createProfileCardController: () => ({
        sync: () => true,
        refreshQuota: async () => null,
        onTurnFinished: () => {
          turnFinishedCount++;
        },
        openCalibration: () => {},
        destroy: () => {},
        getDebugState: () => ({}),
      }),
    },
  };
  bootBox.globalThis = bootBox;
  vm.runInNewContext(readFileSync(resolve(ROOT, 'src', 'renderer', 'bootstrap.js'), 'utf8'), bootBox);
  bootBox.__agCompanion.notifyTurnFinished({ conversationId: 'conv-stop' });
  assert.equal(turnFinishedCount, 1);
  bootBox.__agCompanion.dispose();
});
