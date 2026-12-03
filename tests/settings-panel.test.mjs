import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import test from 'node:test';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

function createMockEnv() {
  const storageMap = new Map();
  const fakeLocalStorage = {
    getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
    setItem: (k, v) => {
      storageMap.set(k, String(v));
    },
    removeItem: (k) => {
      storageMap.delete(k);
    },
  };

  function matchSingleToken(el, token) {
    if (!el || !token) return false;
    let rest = token.trim();
    const tagMatch = rest.match(/^[a-zA-Z0-9-]+/);
    if (tagMatch) {
      if (el.tagName.toLowerCase() !== tagMatch[0].toLowerCase()) return false;
      rest = rest.slice(tagMatch[0].length);
    }
    while (rest.length > 0) {
      if (rest.startsWith('#')) {
        const m = rest.slice(1).match(/^[^\s.#\[]+/);
        if (!m || el.id !== m[0]) return false;
        rest = rest.slice(1 + m[0].length);
      } else if (rest.startsWith('.')) {
        const m = rest.slice(1).match(/^[^\s.#\[]+/);
        if (!m || !el.className.split(/\s+/).includes(m[0])) return false;
        rest = rest.slice(1 + m[0].length);
      } else if (rest.startsWith('[')) {
        const end = rest.indexOf(']');
        if (end < 0) return false;
        const inner = rest.slice(1, end);
        const eqIdx = inner.indexOf('=');
        if (eqIdx < 0) {
          if (!el.hasAttribute(inner)) return false;
        } else {
          const key = inner.slice(0, eqIdx);
          const val = inner.slice(eqIdx + 1).replace(/^"|"$/g, '');
          if (el.getAttribute(key) !== val) return false;
        }
        rest = rest.slice(end + 1);
      } else {
        return false;
      }
    }
    return true;
  }

  function matchSelector(el, sel) {
    const branches = sel.split(',').map((s) => s.trim()).filter(Boolean);
    for (const branch of branches) {
      const parts = branch.split(/\s+/).filter(Boolean);
      if (parts.length === 0) continue;
      if (!matchSingleToken(el, parts[parts.length - 1])) continue;
      let cur = el.parentElement;
      let idx = parts.length - 2;
      while (idx >= 0 && cur) {
        if (matchSingleToken(cur, parts[idx])) idx--;
        cur = cur.parentElement;
      }
      if (idx < 0) return true;
    }
    return false;
  }

  function findAll(root, sel, out = []) {
    for (const child of root.children) {
      if (matchSelector(child, sel)) out.push(child);
      findAll(child, sel, out);
    }
    return out;
  }

  function findFirst(root, sel) {
    for (const child of root.children) {
      if (matchSelector(child, sel)) return child;
      const nested = findFirst(child, sel);
      if (nested) return nested;
    }
    return null;
  }

  let docRef = null;
  function makeEl(tagName) {
    const attrs = new Map();
    const listeners = new Map();
    let _text = '';
    const el = {
      tagName: tagName.toUpperCase(),
      id: '',
      className: '',
      get textContent() {
        if (el.children.length > 0) {
          return _text + el.children.map((c) => c.textContent).join('');
        }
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
        return cur === docRef.documentElement;
      },
      get nextSibling() {
        if (!el.parentElement) return null;
        const idx = el.parentElement.children.indexOf(el);
        return idx >= 0 ? el.parentElement.children[idx + 1] || null : null;
      },
      get nextElementSibling() {
        return el.nextSibling;
      },
      get lastElementChild() {
        return el.children[el.children.length - 1] || null;
      },
      get firstElementChild() {
        return el.children[0] || null;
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
      closest(sel) {
        let cur = el;
        while (cur && cur.tagName) {
          if (matchSelector(cur, sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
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
        const event = { preventDefault() {}, stopPropagation() {}, ...ev };
        for (const fn of listeners.get(event.type) || []) fn(event);
      },
      click() {
        el.dispatchEvent({ type: 'click', target: el });
      },
      querySelector(sel) {
        return findFirst(el, sel);
      },
      querySelectorAll(sel) {
        return findAll(el, sel);
      },
      getBoundingClientRect() {
        return { top: 0, left: 0, width: 260, height: 42, bottom: 42, right: 260 };
      },
    };
    return el;
  }

  docRef = {
    hidden: false,
    documentElement: makeEl('html'),
    head: null,
    body: null,
    createElement: (tag) => makeEl(tag),
    createElementNS: (_ns, tag) => makeEl(tag),
    getElementById: (id) => findFirst(docRef.documentElement, `#${id}`),
    querySelector: (sel) => findFirst(docRef.documentElement, sel),
    querySelectorAll: (sel) => findAll(docRef.documentElement, sel),
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  docRef.head = makeEl('head');
  docRef.body = makeEl('body');
  docRef.documentElement.appendChild(docRef.head);
  docRef.documentElement.appendChild(docRef.body);

  return { doc: docRef, makeEl, fakeLocalStorage, storageMap };
}

test('Appearance settings card independently toggles Follow-up & Profile Card and switches Pro badge style live', async () => {
  const { doc, makeEl, fakeLocalStorage, storageMap } = createMockEnv();

  // Build sidebar DOM matching Antigravity structure
  const sidebar = makeEl('aside');
  const navItems = makeEl('div');
  navItems.setAttribute('data-testid', 'sidebar-navigation-items');
  const custLink = makeEl('a');
  custLink.setAttribute('href', '/customizations');
  navItems.appendChild(custLink);

  const footerBox = makeEl('div');
  const settingsBtn = makeEl('button');
  settingsBtn.setAttribute('data-testid', 'settings-button');
  footerBox.appendChild(settingsBtn);

  sidebar.appendChild(navItems);
  sidebar.appendChild(footerBox);
  doc.body.appendChild(sidebar);

  // Build native Settings -> Appearance modal DOM matching Antigravity structure
  const dialog = makeEl('div');
  dialog.setAttribute('role', 'dialog');
  const panel = makeEl('div');
  panel.className = 'p-6';
  const headingWrap = makeEl('div');
  const heading = makeEl('h2');
  heading.textContent = '外观';
  headingWrap.appendChild(heading);

  const sectionsWrap = makeEl('div');
  const lightSec = makeEl('div');
  lightSec.className = 'space-y-2';
  const lightTitle = makeEl('h3');
  lightTitle.textContent = '浅色主题';
  lightSec.appendChild(lightTitle);
  sectionsWrap.appendChild(lightSec);

  panel.appendChild(headingWrap);
  panel.appendChild(sectionsWrap);
  dialog.appendChild(panel);
  doc.body.appendChild(dialog);

  const fakeStore = {
    getState: () => ({
      userStatus: { name: 'Tester', email: 'tester@example.com', userTier: { id: 'g1-pro', name: 'Google AI Pro' } },
      trajectorySummaries: { summaries: {} },
    }),
    subscribe: () => () => {},
  };
  settingsBtn['__reactFiber$test'] = {
    memoizedProps: { store: fakeStore },
    dependencies: null,
    return: null,
  };

  const rpcCalls = [];
  const box = {
    globalThis: {},
    document: doc,
    localStorage: fakeLocalStorage,
    setTimeout,
    clearTimeout,
    location: { pathname: '/' },
    __agCompanionBootConfig: {
      version: '0.1.0',
      hash: 'test-settings-hash',
      cssText: '/* mock-css */',
      initialState: {
        settings: {
          language: 'zh-CN',
          enableProfileCard: true,
          enableFollowup: true,
          enableVoiceOrb: true,
          tierBadgeStyle: 'pearl',
        },
        followups: { collapsed: false, showCompleted: false, items: [] },
      },
    },
    __agCompanionHost(raw) {
      const req = JSON.parse(raw);
      rpcCalls.push(req);
      setImmediate(() => {
        if (req.method === 'settings.update') {
          box.__agCompanionReceive(req.id, { settings: { ...(req.params?.patch || {}) } });
        } else {
          box.__agCompanionReceive(req.id, null);
        }
      });
    },
  };
  box.globalThis = box;

  vm.runInNewContext(readFileSync(resolve(ROOT, 'src', 'renderer', 'i18n.js'), 'utf8'), box);
  vm.runInNewContext(readFileSync(resolve(ROOT, 'src', 'renderer', 'profile-card.js'), 'utf8'), box);
  vm.runInNewContext(readFileSync(resolve(ROOT, 'src', 'renderer', 'followup-widget.js'), 'utf8'), box);
  vm.runInNewContext(readFileSync(resolve(ROOT, 'src', 'renderer', 'voice-orb.js'), 'utf8'), box);
  vm.runInNewContext(readFileSync(resolve(ROOT, 'src', 'renderer', 'bootstrap.js'), 'utf8'), box);

  // 1. Initial boot mounts Settings card inside Appearance modal, Profile Card, and Follow-up UI.
  const sec = doc.getElementById('ag-cmp-settings-sec');
  assert.ok(sec);
  assert.equal(sec.parentElement, sectionsWrap);
  assert.equal(doc.documentElement.getAttribute('data-ag-cmp-badge-style'), 'pearl');
  assert.ok(doc.querySelector('[data-testid="ag-cmp-sidebar-profile-card"]'));
  assert.ok(doc.querySelector('[data-testid="ag-cmp-followup-nav"]'));
  assert.ok(doc.querySelector('[data-testid="ag-cmp-followup-widget"]'));
  assert.ok(doc.getElementById('ag-cmp-profile-card-css'));

  // Calling sync repeatedly must not duplicate #ag-cmp-settings-sec.
  box.__agCompanion.sync();
  assert.equal(doc.querySelectorAll('#ag-cmp-settings-sec').length, 1);

  // 2. Expand collapsible Settings card & switch Pro badge style to Tinted.
  const headToggle = doc.querySelector('[data-testid="ag-cmp-settings-toggle"]');
  assert.equal(headToggle.getAttribute('aria-expanded'), 'false');
  headToggle.click();
  assert.equal(headToggle.getAttribute('aria-expanded'), 'true');
  assert.equal(storageMap.get('ag-cmp:settings-open'), '1');

  const tintedBtn = doc.querySelector('[data-testid="ag-cmp-badge-tinted"]');
  tintedBtn.click();
  assert.equal(doc.documentElement.getAttribute('data-ag-cmp-badge-style'), 'tinted');
  assert.equal(tintedBtn.getAttribute('data-active'), '1');
  assert.equal(JSON.parse(storageMap.get('ag-cmp:ui-prefs:v1')).tierBadgeStyle, 'tinted');
  await new Promise((r) => setImmediate(r));
  assert.equal(
    rpcCalls.some((c) => c.method === 'settings.update' && c.params?.patch?.tierBadgeStyle === 'tinted'),
    true,
  );

  // 3. Turn OFF Follow-up only ("二选一" — keep Profile Card active).
  const fuToggle = doc.querySelector('[data-testid="ag-cmp-toggle-followup"]');
  fuToggle.click();
  assert.equal(fuToggle.getAttribute('aria-checked'), 'false');
  assert.equal(doc.querySelector('[data-testid="ag-cmp-followup-nav"]'), null);
  assert.equal(doc.querySelector('[data-testid="ag-cmp-followup-widget"]'), null);
  assert.ok(doc.querySelector('[data-testid="ag-cmp-sidebar-profile-card"]'));

  // 4. Turn Follow-up back ON and turn Profile Card OFF ("二选一" — Follow-up only).
  fuToggle.click();
  assert.ok(doc.querySelector('[data-testid="ag-cmp-followup-nav"]'));
  assert.ok(doc.querySelector('[data-testid="ag-cmp-followup-widget"]'));

  const profToggle = doc.querySelector('[data-testid="ag-cmp-toggle-profile-card"]');
  profToggle.click();
  assert.equal(profToggle.getAttribute('aria-checked'), 'false');
  assert.equal(doc.querySelector('[data-testid="ag-cmp-sidebar-profile-card"]'), null);
  assert.equal(doc.documentElement.hasAttribute('data-ag-cmp-profile-card'), false);
  // Follow-up & shared CSS must remain intact even with Profile Card off!
  assert.ok(doc.querySelector('[data-testid="ag-cmp-followup-nav"]'));
  assert.ok(doc.querySelector('[data-testid="ag-cmp-followup-widget"]'));
  assert.ok(doc.getElementById('ag-cmp-profile-card-css'));
  assert.equal(doc.querySelector('[data-setting="tierBadgeStyle"]').getAttribute('data-dimmed'), '1');

  // 4b. Toggle Voice Call Orb independently.
  const voiceToggle = doc.querySelector('[data-testid="ag-cmp-toggle-voice-orb"]');
  assert.ok(voiceToggle);
  assert.equal(voiceToggle.getAttribute('aria-checked'), 'true');
  voiceToggle.click();
  assert.equal(voiceToggle.getAttribute('aria-checked'), 'false');
  assert.equal(box.__agCompanion.getPrefs().enableVoiceOrb, false);
  voiceToggle.click();
  assert.equal(voiceToggle.getAttribute('aria-checked'), 'true');
  assert.equal(box.__agCompanion.getPrefs().enableVoiceOrb, true);

  // 5. Dispose cleans up Appearance section, styles, and badge attribute cleanly.
  box.__agCompanion.dispose();
  assert.equal(doc.querySelectorAll('#ag-cmp-settings-sec').length, 0);
  assert.equal(doc.getElementById('ag-cmp-profile-card-css'), null);
  assert.equal(doc.documentElement.hasAttribute('data-ag-cmp-badge-style'), false);
});

test('hot-reload deduplicates stale Follow-up nodes, neuters superseded instances via bootSeq, and keeps Profile Card mounted', async () => {
  const { doc, makeEl, fakeLocalStorage } = createMockEnv();

  const sidebar = makeEl('aside');
  const navItems = makeEl('div');
  navItems.setAttribute('data-testid', 'sidebar-navigation-items');
  const custLink = makeEl('a');
  custLink.setAttribute('href', '/customizations');
  const staleNav = makeEl('button');
  staleNav.setAttribute('data-testid', 'ag-cmp-followup-nav');
  navItems.appendChild(staleNav);
  navItems.appendChild(custLink);

  const staleWidget = makeEl('section');
  staleWidget.setAttribute('data-testid', 'ag-cmp-followup-widget');

  const footerBox = makeEl('div');
  const settingsBtn = makeEl('button');
  settingsBtn.setAttribute('data-testid', 'settings-button');
  footerBox.appendChild(settingsBtn);

  sidebar.appendChild(navItems);
  sidebar.appendChild(staleWidget);
  sidebar.appendChild(footerBox);
  doc.body.appendChild(sidebar);

  const fakeStore = {
    getState: () => ({
      userStatus: { name: 'Tester', email: 'tester@example.com', userTier: { id: 'g1-pro', name: 'Google AI Pro' } },
      trajectorySummaries: { summaries: {} },
    }),
    subscribe: () => () => {},
  };
  settingsBtn['__reactFiber$test'] = {
    memoizedProps: { store: fakeStore },
    dependencies: null,
    return: null,
  };

  const observers = [];
  class MockMutationObserver {
    constructor(cb) {
      this.cb = cb;
      this.active = false;
      observers.push(this);
    }
    observe() {
      this.active = true;
    }
    disconnect() {
      this.active = false;
    }
  }

  const box = {
    globalThis: {},
    document: doc,
    localStorage: fakeLocalStorage,
    MutationObserver: MockMutationObserver,
    setTimeout,
    clearTimeout,
    location: { pathname: '/' },
    __agCompanionBootConfig: {
      version: '0.1.0',
      hash: 'test-reload-1',
      cssText: '/* mock-css */',
      initialState: {
        settings: {
          language: 'zh-CN',
          enableProfileCard: true,
          enableFollowup: true,
          enableVoiceOrb: true,
          tierBadgeStyle: 'pearl',
        },
        followups: { collapsed: false, showCompleted: false, items: [] },
      },
    },
    __agCompanionHost() {},
  };
  box.globalThis = box;

  vm.runInNewContext(readFileSync(resolve(ROOT, 'src', 'renderer', 'i18n.js'), 'utf8'), box);
  vm.runInNewContext(readFileSync(resolve(ROOT, 'src', 'renderer', 'profile-card.js'), 'utf8'), box);
  vm.runInNewContext(readFileSync(resolve(ROOT, 'src', 'renderer', 'followup-widget.js'), 'utf8'), box);
  vm.runInNewContext(readFileSync(resolve(ROOT, 'src', 'renderer', 'voice-orb.js'), 'utf8'), box);
  const bootstrapSrc = readFileSync(resolve(ROOT, 'src', 'renderer', 'bootstrap.js'), 'utf8');

  // First boot followed by second boot WITHOUT calling dispose() (simulates missed dispose / crashed intermediate boot).
  vm.runInNewContext(bootstrapSrc, box);
  box.__agCompanionBootConfig = {
    ...box.__agCompanionBootConfig,
    hash: 'test-reload-2',
  };
  vm.runInNewContext(bootstrapSrc, box);

  assert.equal(observers.length, 2);
  // Triggering superseded observer must make it self-disconnect without breaking the active instance.
  observers[0].cb([{ type: 'childList', target: sidebar }]);
  await new Promise((r) => setTimeout(r, 90));

  assert.equal(observers.filter((o) => o.active).length, 1);
  assert.equal(observers[0].active, false);
  assert.equal(observers[1].active, true);
  assert.equal(doc.querySelectorAll('[data-testid="ag-cmp-followup-nav"]').length, 1);
  assert.equal(doc.querySelectorAll('[data-testid="ag-cmp-followup-widget"]').length, 1);
  assert.equal(doc.querySelectorAll('[data-testid="ag-cmp-sidebar-profile-card"]').length, 1);
  assert.equal(doc.documentElement.getAttribute('data-ag-cmp-profile-card'), '1');

  box.__agCompanion.dispose();
  assert.equal(observers.filter((o) => o.active).length, 0);
});
