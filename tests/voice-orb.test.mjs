import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import test from 'node:test';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

function createOrbDomEnv() {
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
      if (!parts.length || !matchSingleToken(el, parts[parts.length - 1])) continue;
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
      const hit = findFirst(child, sel);
      if (hit) return hit;
    }
    return null;
  }

  const arcRecords = [];
  const gradientRecords = [];
  const fillStyles = [];
  const activeRafs = new Map();
  let nextRafId = 1;
  const storage = new Map();
  const winListeners = new Map();

  let docRef = null;
  function makeEl(tagName) {
    const attrs = new Map();
    const listeners = new Map();
    let _text = '';
    const el = {
      tagName: tagName.toUpperCase(),
      id: '',
      className: '',
      type: '',
      hidden: false,
      style: {},
      children: [],
      parentElement: null,
      rectHeight: 48,
      get textContent() {
        return el.children.length > 0 ? _text + el.children.map((c) => c.textContent).join(' ') : _text;
      },
      set textContent(v) {
        _text = String(v ?? '');
        for (const c of el.children) c.parentElement = null;
        el.children.length = 0;
      },
      get isConnected() {
        let cur = el;
        while (cur.parentElement) cur = cur.parentElement;
        return cur === docRef.documentElement;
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
      get firstChild() {
        return el.children[0] || null;
      },
      appendChild(child) {
        if (child.parentElement) child.remove();
        child.parentElement = el;
        el.children.push(child);
        return child;
      },
      insertBefore(child, refChild) {
        if (child.parentElement) child.remove();
        child.parentElement = el;
        const idx = refChild ? el.children.indexOf(refChild) : -1;
        if (idx >= 0) el.children.splice(idx, 0, child);
        else el.children.push(child);
        return child;
      },
      remove() {
        if (el.parentElement) {
          el.parentElement.children = el.parentElement.children.filter((c) => c !== el);
          el.parentElement = null;
        }
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      dispatchEvent(ev) {
        for (const fn of listeners.get(ev.type) || []) fn(ev);
      },
      click() {
        el.dispatchEvent({ type: 'click', stopPropagation: () => {}, preventDefault: () => {} });
      },
      closest(sel) {
        let cur = el;
        while (cur) {
          if (matchSelector(cur, sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      contains(node) {
        for (let cur = node; cur; cur = cur.parentElement) {
          if (cur === el) return true;
        }
        return false;
      },
      querySelector: (sel) => findFirst(el, sel),
      querySelectorAll: (sel) => findAll(el, sel),
      getBoundingClientRect: () => ({ left: 400, top: 600, width: 520, height: el.rectHeight }),
      getContext: () => ({
        _fillStyle: '',
        set fillStyle(v) {
          this._fillStyle = v;
          if (typeof v === 'string') fillStyles.push(v);
        },
        get fillStyle() {
          return this._fillStyle;
        },
        setTransform() {},
        clearRect() {},
        createRadialGradient(x0, y0, r0, x1, y1, r1) {
          const stops = [];
          gradientRecords.push({ x0, y0, r0, x1, y1, r1, stops });
          return { addColorStop: (off, col) => stops.push([off, col]) };
        },
        beginPath() {},
        moveTo() {},
        lineTo() {},
        stroke() {},
        arc(x, y, r) {
          arcRecords.push({ x, y, r });
        },
        fill() {},
      }),
    };
    return el;
  }

  const html = makeEl('html');
  const body = makeEl('body');
  html.appendChild(body);
  const doc = {
    documentElement: html,
    body,
    createElement: (t) => makeEl(t),
    createElementNS: (_ns, t) => makeEl(t),
    querySelector: (sel) => findFirst(body, sel),
    querySelectorAll: (sel) => findAll(body, sel),
    getElementById: (id) => findFirst(body, `#${id}`),
    addEventListener() {},
    removeEventListener() {},
  };
  docRef = doc;

  const win = {
    innerWidth: 1280,
    innerHeight: 800,
    devicePixelRatio: 2,
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
    },
    matchMedia: () => ({ matches: false }),
    requestAnimationFrame(fn) {
      const id = nextRafId++;
      activeRafs.set(id, fn);
      return id;
    },
    cancelAnimationFrame(id) {
      activeRafs.delete(id);
    },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const arr = winListeners.get(type);
      if (arr) winListeners.set(type, arr.filter((f) => f !== fn));
    },
    dispatchEvent(ev) {
      for (const fn of [...(winListeners.get(ev.type) || [])]) fn(ev);
    },
  };

  const box = { globalThis: {}, document: doc, window: win, setTimeout, clearTimeout };
  box.globalThis = box;
  vm.runInNewContext(readFileSync(resolve(ROOT, 'src', 'renderer', 'i18n.js'), 'utf8'), box);
  vm.runInNewContext(readFileSync(resolve(ROOT, 'src', 'renderer', 'voice-orb.js'), 'utf8'), box);

  return {
    doc,
    win,
    makeEl,
    activeRafs,
    arcRecords,
    gradientRecords,
    fillStyles,
    api: box.__agCompanionVoiceOrb,
  };
}

test('createOrbParticles and deriveVoiceMode generate valid 3D constellation targets and states', () => {
  const { api } = createOrbDomEnv();
  const pts = api.createOrbParticles(96);
  assert.equal(pts.length, 96);
  for (const p of pts) {
    assert.ok(Number.isFinite(p.sx) && Number.isFinite(p.sy) && Number.isFinite(p.sz));
    assert.ok(Number.isFinite(p.tx) && Number.isFinite(p.ty) && Number.isFinite(p.tz));
    assert.ok(Math.abs(Math.hypot(p.sx, p.sy, p.sz) - 1) < 1e-4);
  }

  assert.equal(api.deriveVoiceMode({ speakerLabel: 'You', isTurnRunning: false, isMuted: false }), 'listening');
  assert.equal(api.deriveVoiceMode({ speakerLabel: 'Gemini', isTurnRunning: false, isMuted: false }), 'speaking');
  assert.equal(api.deriveVoiceMode({ speakerLabel: 'Antigravity', isTurnRunning: true, isMuted: false }), 'speaking');
  assert.equal(api.deriveVoiceMode({ speakerLabel: 'You', isTurnRunning: true, isMuted: false }), 'thinking');
  assert.equal(api.deriveVoiceMode({ speakerLabel: 'You', isTurnRunning: false, isMuted: true }), 'muted');
});

test('findVoiceCallBar discovers live call bar while ignoring composer and mounts interactive Voice Orb', () => {
  const { doc, win, makeEl, activeRafs, api } = createOrbDomEnv();

  // Mount mock composer card that should never be touched.
  const composerWrap = makeEl('div');
  composerWrap.setAttribute('data-testid', 'agent-input-box');
  const ce = makeEl('div');
  ce.setAttribute('contenteditable', 'true');
  composerWrap.appendChild(ce);
  doc.body.appendChild(composerWrap);

  // Mount double-wrapped native voice call bar above composer.
  const outerWrap = makeEl('div');
  const innerBar = makeEl('div');
  const who = makeEl('span');
  who.textContent = 'You';
  const timer = makeEl('span');
  timer.textContent = '12:39';

  let micClicked = 0;
  let speakerClicked = 0;
  let endClicked = 0;
  const micBtn = makeEl('button');
  micBtn.setAttribute('aria-label', 'Mute microphone');
  micBtn.addEventListener('click', () => micClicked++);
  const spkBtn = makeEl('button');
  spkBtn.setAttribute('aria-label', 'Speaker volume');
  spkBtn.addEventListener('click', () => speakerClicked++);
  const endBtn = makeEl('button');
  endBtn.textContent = '× End';
  endBtn.addEventListener('click', () => endClicked++);

  innerBar.appendChild(who);
  innerBar.appendChild(timer);
  innerBar.appendChild(micBtn);
  innerBar.appendChild(spkBtn);
  innerBar.appendChild(endBtn);
  outerWrap.appendChild(innerBar);
  doc.body.appendChild(outerWrap);

  let enabled = true;
  let running = false;
  const ctl = api.createVoiceOrbController({
    doc,
    win,
    isDestroyed: () => false,
    getEnabled: () => enabled,
    getLang: () => 'en',
    hasRunningTurn: () => running,
  });

  // Sync mounts orb, hides double-bordered host wrapper, and starts rAF loop.
  assert.equal(ctl.sync(), true);
  assert.equal(outerWrap.getAttribute(api.HIDDEN_ATTR), '1');
  assert.equal(composerWrap.hasAttribute(api.HIDDEN_ATTR), false);
  assert.ok(activeRafs.size > 0);
  const orb = doc.querySelector(`[data-testid="${api.ORB_ROOT_TESTID}"]`);
  assert.ok(orb);
  assert.equal(orb.getAttribute('data-mode'), 'listening');
  assert.equal(doc.querySelector('[data-testid="ag-cmp-voice-pill"]').textContent.includes('12:39'), true);

  // AI speaker switch updates mode to speaking; running turn sets thinking.
  who.textContent = 'Gemini';
  ctl.sync();
  assert.equal(orb.getAttribute('data-mode'), 'speaking');
  who.textContent = 'You';
  running = true;
  ctl.sync();
  assert.equal(orb.getAttribute('data-mode'), 'thinking');
  running = false;

  // Pill controls forward clicks cleanly and toggle native bar visibility with single-border cleanup.
  doc.querySelector('[data-testid="ag-cmp-voice-mic"]').click();
  doc.querySelector('[data-testid="ag-cmp-voice-speaker"]').click();
  assert.equal(micClicked, 1);
  assert.equal(speakerClicked, 1);

  doc.querySelector('[data-testid="ag-cmp-voice-native"]').click();
  assert.equal(outerWrap.hasAttribute(api.HIDDEN_ATTR), false);
  assert.equal(outerWrap.getAttribute(api.CLEAN_ATTR), '1');

  doc.querySelector('[data-testid="ag-cmp-voice-end"]').click();
  assert.equal(endClicked, 1);

  // Disabling module restores host wrapper, unmounts orb, and stops rAF (0% idle CPU).
  enabled = false;
  ctl.sync();
  assert.equal(outerWrap.hasAttribute(api.HIDDEN_ATTR), false);
  assert.equal(outerWrap.hasAttribute(api.CLEAN_ATTR), false);
  assert.equal(doc.querySelector(`[data-testid="${api.ORB_ROOT_TESTID}"]`), null);
  assert.equal(activeRafs.size, 0);

  // Re-enabling mounts again; removing call bar unmounts cleanly.
  enabled = true;
  ctl.sync();
  assert.ok(doc.querySelector(`[data-testid="${api.ORB_ROOT_TESTID}"]`));
  outerWrap.remove();
  ctl.sync();
  assert.equal(doc.querySelector(`[data-testid="${api.ORB_ROOT_TESTID}"]`), null);
  assert.equal(activeRafs.size, 0);

  ctl.destroy();
});

test('findVoiceCallBar collapses default expanded .surface-composer-card voice panel and tracks live state', async () => {
  const { doc, win, makeEl, activeRafs, api } = createOrbDomEnv();

  const observedCalls = [];
  let disconnectedCount = 0;
  let lastObserverCb = null;
  win.MutationObserver = class MockMutationObserver {
    constructor(cb) {
      lastObserverCb = cb;
    }
    observe(target, options) {
      observedCalls.push({ target, options });
    }
    disconnect() {
      disconnectedCount++;
    }
  };

  // Exact live Antigravity DOM structure from media_1796295028320_dc1b1e7f.jpg:
  // agent-input-box -> #antigravity.agentSidePanelInputBox -> [voiceOuterWrap, realComposerCard]
  const inputBox = makeEl('div');
  inputBox.setAttribute('data-testid', 'agent-input-box');
  const sidePanelBox = makeEl('div');
  sidePanelBox.id = 'antigravity.agentSidePanelInputBox';
  inputBox.appendChild(sidePanelBox);

  const voiceOuterWrap = makeEl('div');
  voiceOuterWrap.rectHeight = 236;
  const voiceCard = makeEl('div');
  voiceCard.className = 'surface-composer-card';
  voiceCard.rectHeight = 228;

  const headerRow = makeEl('div');
  headerRow.rectHeight = 44;
  const who = makeEl('span');
  who.textContent = 'Antigravity';
  const timer = makeEl('span');
  timer.textContent = '0:08';

  const micBtn = makeEl('button');
  micBtn.setAttribute('aria-label', 'Toggle microphone');
  const spkBtn = makeEl('button');
  spkBtn.setAttribute('aria-label', 'Toggle speaker');
  const speedBtn = makeEl('button');
  speedBtn.textContent = '1.0x';
  const chevBtn = makeEl('button');
  chevBtn.setAttribute('aria-label', 'Collapse transcript');
  const endBtn = makeEl('button');
  const endSvg = makeEl('svg');
  const endTitle = makeEl('title');
  endTitle.textContent = 'Close';
  endSvg.appendChild(endTitle);
  const endSpan = makeEl('span');
  endSpan.textContent = 'End';
  endBtn.appendChild(endSvg);
  endBtn.appendChild(endSpan);

  headerRow.appendChild(who);
  headerRow.appendChild(timer);
  headerRow.appendChild(micBtn);
  headerRow.appendChild(spkBtn);
  headerRow.appendChild(speedBtn);
  headerRow.appendChild(chevBtn);
  headerRow.appendChild(endBtn);

  const transcriptBody = makeEl('div');
  transcriptBody.rectHeight = 180;
  transcriptBody.textContent = '正在聆听，您可以随时提问。';

  voiceCard.appendChild(headerRow);
  voiceCard.appendChild(transcriptBody);
  voiceOuterWrap.appendChild(voiceCard);

  const realComposerCard = makeEl('div');
  realComposerCard.className = 'surface-composer-card';
  realComposerCard.rectHeight = 98;
  const ce = makeEl('div');
  ce.setAttribute('contenteditable', 'true');
  const footer = makeEl('div');
  footer.className = 'agy-composer-footer';
  realComposerCard.appendChild(ce);
  realComposerCard.appendChild(footer);

  sidePanelBox.appendChild(voiceOuterWrap);
  sidePanelBox.appendChild(realComposerCard);
  doc.body.appendChild(inputBox);

  const detected = api.findVoiceCallBar(doc);
  assert.ok(detected);
  assert.equal(detected.hostContainer, voiceOuterWrap);
  assert.equal(detected.barEl, headerRow);
  assert.equal(detected.speakerLabel, 'Antigravity');
  assert.equal(detected.timerText, '0:08');
  assert.equal(detected.isListeningPromptOnly, true);

  let running = false;
  const ctl = api.createVoiceOrbController({
    doc,
    win,
    isDestroyed: () => false,
    getEnabled: () => true,
    getLang: () => 'en',
    hasRunningTurn: () => running,
  });

  // Default expanded voice card (>135px, 2 children, .surface-composer-card) MUST hide and mount orb.
  assert.equal(ctl.sync(), true);
  assert.equal(voiceOuterWrap.getAttribute(api.HIDDEN_ATTR), '1');
  assert.equal(realComposerCard.hasAttribute(api.HIDDEN_ATTR), false);
  assert.equal(sidePanelBox.hasAttribute(api.HIDDEN_ATTR), false);
  assert.equal(inputBox.hasAttribute(api.HIDDEN_ATTR), false);

  const orb = doc.querySelector(`[data-testid="${api.ORB_ROOT_TESTID}"]`);
  assert.ok(orb);
  assert.equal(orb.getAttribute('data-mode'), 'listening');
  const lbl = doc.querySelector('.ag-cmp-voice-lbl');
  assert.equal(lbl.textContent, 'Listening');
  assert.equal(doc.querySelector('.ag-cmp-voice-timer').textContent, '0:08');

  // Scoped MutationObserver attached only to voiceOuterWrap
  assert.equal(observedCalls.length, 1);
  assert.equal(observedCalls[0].target, voiceOuterWrap);
  assert.equal(observedCalls[0].options.characterData, true);

  // Ignored self-attribute mutation on hostContainer must not break or reschedule needlessly;
  // live timer + AI transcript mutation updates orb state after debounce.
  timer.textContent = '0:09';
  transcriptBody.textContent = '好的，我来帮你检查一下。';
  lastObserverCb([{ type: 'characterData', target: timer }]);
  await new Promise((r) => setTimeout(r, 90));
  assert.equal(doc.querySelector('.ag-cmp-voice-timer').textContent, '0:09');
  assert.equal(orb.getAttribute('data-mode'), 'speaking');
  assert.equal(lbl.textContent, 'Speaking');

  // Back to listening prompt while turn is running -> thinking; muted when idle -> muted.
  transcriptBody.textContent = '正在聆听，您可以随时提问。';
  running = true;
  ctl.sync();
  assert.equal(orb.getAttribute('data-mode'), 'thinking');

  running = false;
  micBtn.setAttribute('aria-pressed', 'true');
  ctl.sync();
  assert.equal(orb.getAttribute('data-mode'), 'muted');

  // Unmounting / destroying disconnects scoped hostObserver and clears rAF.
  ctl.destroy();
  assert.ok(disconnectedCount >= 1);
  assert.equal(voiceOuterWrap.hasAttribute(api.HIDDEN_ATTR), false);
  assert.equal(activeRafs.size, 0);
});

test('voice orb stays locked when AI speaks and mounts rich role="log" transcript or transient DOM swaps', () => {
  const { doc, win, makeEl, activeRafs, api } = createOrbDomEnv();

  const inputBox = makeEl('div');
  inputBox.setAttribute('data-testid', 'agent-input-box');
  const sidePanelBox = makeEl('div');
  sidePanelBox.id = 'antigravity.agentSidePanelInputBox';
  inputBox.appendChild(sidePanelBox);

  const voiceOuterWrap = makeEl('div');
  voiceOuterWrap.rectHeight = 236;
  const voiceCard = makeEl('div');
  voiceCard.className = 'surface-composer-card';
  voiceCard.rectHeight = 228;

  const headerRow = makeEl('div');
  headerRow.rectHeight = 44;
  const who = makeEl('span');
  who.textContent = 'Antigravity';
  const timer = makeEl('span');
  timer.textContent = '0:12';
  const micBtn = makeEl('button');
  micBtn.setAttribute('aria-label', 'Toggle microphone');
  const spkBtn = makeEl('button');
  spkBtn.setAttribute('aria-label', 'Toggle speaker');
  const endBtn = makeEl('button');
  endBtn.textContent = '× End';
  headerRow.appendChild(who);
  headerRow.appendChild(timer);
  headerRow.appendChild(micBtn);
  headerRow.appendChild(spkBtn);
  headerRow.appendChild(endBtn);

  const transcriptBody = makeEl('div');
  transcriptBody.rectHeight = 180;
  transcriptBody.textContent = '正在聆听，您可以随时提问。';

  voiceCard.appendChild(headerRow);
  voiceCard.appendChild(transcriptBody);
  voiceOuterWrap.appendChild(voiceCard);

  const realComposerCard = makeEl('div');
  realComposerCard.className = 'surface-composer-card';
  const ce = makeEl('div');
  ce.setAttribute('contenteditable', 'true');
  realComposerCard.appendChild(ce);

  sidePanelBox.appendChild(voiceOuterWrap);
  sidePanelBox.appendChild(realComposerCard);
  doc.body.appendChild(inputBox);

  const ctl = api.createVoiceOrbController({
    doc,
    win,
    isDestroyed: () => false,
    getEnabled: () => true,
    getLang: () => 'zh-CN',
    hasRunningTurn: () => false,
  });

  assert.equal(ctl.sync(), true);
  assert.equal(voiceOuterWrap.getAttribute(api.HIDDEN_ATTR), '1');
  const orb = doc.querySelector(`[data-testid="${api.ORB_ROOT_TESTID}"]`);
  assert.equal(orb.getAttribute('data-mode'), 'listening');

  // AI begins speaking: mounts role="log", <article>, <h3>, <pre>, <table>, and 8 transcript action buttons.
  transcriptBody.textContent = '';
  const logEl = makeEl('div');
  logEl.setAttribute('role', 'log');
  logEl.rectHeight = 320;
  const articleEl = makeEl('article');
  const h3El = makeEl('h3');
  h3El.textContent = 'Antigravity';
  const pEl = makeEl('p');
  pEl.textContent = '你好。很高兴再次交流，请问有什么我可以帮你的吗？';
  const preEl = makeEl('pre');
  preEl.textContent = 'const ok = true;';
  const tblEl = makeEl('table');
  articleEl.appendChild(h3El);
  articleEl.appendChild(pEl);
  articleEl.appendChild(preEl);
  articleEl.appendChild(tblEl);
  for (let i = 0; i < 8; i++) {
    const b = makeEl('button');
    b.textContent = `act-${i}`;
    articleEl.appendChild(b);
  }
  logEl.appendChild(articleEl);
  transcriptBody.appendChild(logEl);
  transcriptBody.rectHeight = 340;
  voiceCard.rectHeight = 390;
  voiceOuterWrap.rectHeight = 400;

  assert.equal(ctl.sync(), true);
  assert.equal(api.findVoiceCallBar(doc)?.hostContainer, voiceOuterWrap);
  assert.equal(voiceOuterWrap.getAttribute(api.HIDDEN_ATTR), '1');
  assert.equal(realComposerCard.hasAttribute(api.HIDDEN_ATTR), false);
  assert.equal(orb.getAttribute('data-mode'), 'speaking');
  assert.equal(ctl.getDebugState().hostLocked, true);

  // Transient DOM swap (endBtn temporarily hidden while wrapper stays alive) keeps orb & hidden lock during grace window.
  endBtn.style.display = 'none';
  assert.equal(ctl.sync(), true);
  assert.equal(voiceOuterWrap.getAttribute(api.HIDDEN_ATTR), '1');
  assert.equal(ctl.getDebugState().active, true);
  assert.ok(activeRafs.size > 0);

  // End button reappears cleanly; then true call hangup removes wrapper and unmounts synchronously.
  endBtn.style.display = '';
  assert.equal(ctl.sync(), true);
  assert.equal(voiceOuterWrap.getAttribute(api.HIDDEN_ATTR), '1');

  voiceOuterWrap.remove();
  assert.equal(ctl.sync(), false);
  assert.equal(doc.querySelector(`[data-testid="${api.ORB_ROOT_TESTID}"]`), null);
  assert.equal(activeRafs.size, 0);

  ctl.destroy();
});

test('voice orb suppresses Lexical rich-text captions synchronously and never touches Message input composer', () => {
  const { doc, win, makeEl, activeRafs, api } = createOrbDomEnv();

  let observerCb = null;
  win.MutationObserver = class SyncMockObserver {
    constructor(cb) {
      observerCb = cb;
    }
    observe() {}
    disconnect() {}
  };

  // Real composer identified cleanly by Message input aria-label + footer (even outside agent-input-box).
  const composerShell = makeEl('div');
  const ce = makeEl('div');
  ce.setAttribute('contenteditable', 'true');
  ce.setAttribute('aria-label', 'Message input');
  ce.setAttribute('data-lexical-editor', 'true');
  const footer = makeEl('div');
  footer.className = 'agy-composer-footer';
  composerShell.appendChild(ce);
  composerShell.appendChild(footer);

  // Voice panel deeply nested (11 levels) that mounts Lexical viewer + toolbar + textarea when speech arrives.
  const outerVoice = makeEl('div');
  outerVoice.rectHeight = 260;
  let curParent = outerVoice;
  for (let d = 0; d < 10; d++) {
    const child = makeEl('div');
    curParent.appendChild(child);
    curParent = child;
  }
  const titleEl = makeEl('span');
  titleEl.textContent = 'Antigravity';
  const timerEl = makeEl('span');
  timerEl.textContent = '0:32';
  const micBtn = makeEl('button');
  micBtn.setAttribute('aria-label', 'Mute');
  const endBtn = makeEl('button');
  endBtn.textContent = '✖ End';
  curParent.appendChild(titleEl);
  curParent.appendChild(timerEl);
  curParent.appendChild(micBtn);
  curParent.appendChild(endBtn);

  const richBody = makeEl('div');
  richBody.textContent = '正在聆听，您可以随时提问。';
  outerVoice.appendChild(richBody);

  const sharedParent = makeEl('div');
  sharedParent.appendChild(outerVoice);
  sharedParent.appendChild(composerShell);
  doc.body.appendChild(sharedParent);

  const ctl = api.createVoiceOrbController({
    doc,
    win,
    isDestroyed: () => false,
    getEnabled: () => true,
    getLang: () => 'zh-CN',
    hasRunningTurn: () => false,
  });

  assert.equal(ctl.sync(), true);
  assert.equal(ctl.isCallActive(), true);
  assert.equal(outerVoice.getAttribute(api.HIDDEN_ATTR), '1');
  assert.equal(composerShell.hasAttribute(api.HIDDEN_ATTR), false);

  // Speech recognition / AI speech inserts Lexical rich text + toolbar + textarea directly into voice panel:
  // structural hostObserver sync runs synchronously (0ms) and keeps outerVoice locked hidden!
  richBody.textContent = '';
  const lexEl = makeEl('div');
  lexEl.setAttribute('data-lexical-editor', 'true');
  lexEl.setAttribute('contenteditable', 'true');
  lexEl.textContent = '识别到你说话以后生成的富文本回复。';
  const ta = makeEl('textarea');
  const tb = makeEl('div');
  tb.setAttribute('data-testid', 'cascade-system-message-toolbar');
  richBody.appendChild(lexEl);
  richBody.appendChild(ta);
  richBody.appendChild(tb);

  outerVoice.removeAttribute(api.HIDDEN_ATTR);
  observerCb([{ type: 'childList', target: richBody, addedNodes: [lexEl, ta, tb] }]);

  // Must re-lock immediately (0ms, no setTimeout wait) and switch orb to speaking mode!
  assert.equal(outerVoice.getAttribute(api.HIDDEN_ATTR), '1');
  assert.equal(composerShell.hasAttribute(api.HIDDEN_ATTR), false);
  const orb = doc.querySelector(`[data-testid="${api.ORB_ROOT_TESTID}"]`);
  assert.equal(orb.getAttribute('data-mode'), 'speaking');

  ctl.destroy();
  assert.equal(activeRafs.size, 0);
});

test('findVoiceCallBar anchors real Antigravity voice-teleprompter-slot across concatenated You1:00 speech without dropping', () => {
  const { doc, win, makeEl, activeRafs, api } = createOrbDomEnv();

  // Exact Antigravity DOM structure from live diagnostic snapshot:
  // agent-input-box -> [voice-teleprompter-slot, #antigravity.agentSidePanelInputBox]
  const inputBox = makeEl('div');
  inputBox.setAttribute('data-testid', 'agent-input-box');

  const voiceSlot = makeEl('div');
  voiceSlot.setAttribute('data-testid', 'voice-teleprompter-slot');
  voiceSlot.className = 'agy-live-dock-slot relative z-[1] -mb-5 px-3';
  voiceSlot.rectHeight = 229;

  const srWrap = makeEl('div');
  const sr1 = makeEl('span');
  sr1.className = 'sr-only';
  const sr2 = makeEl('span');
  sr2.className = 'sr-only';
  const liveDocked = makeEl('section');
  liveDocked.setAttribute('data-testid', 'live-docked');
  liveDocked.rectHeight = 227;

  const headerPad = makeEl('div');
  headerPad.className = 'px-2 py-2';
  const controls = makeEl('div');
  controls.setAttribute('data-testid', 'voice-call-controls');
  controls.setAttribute('role', 'group');

  const leftInfo = makeEl('div');
  const speakerTimerSpan = makeEl('span');
  speakerTimerSpan.textContent = 'Antigravity0:08';
  leftInfo.appendChild(speakerTimerSpan);

  const btnGroup = makeEl('div');
  const micBtn = makeEl('button');
  micBtn.setAttribute('data-testid', 'voice-mute-button');
  const spkBtn = makeEl('button');
  spkBtn.setAttribute('data-testid', 'voice-call-agent-mute');
  const spdBtn = makeEl('button');
  spdBtn.setAttribute('data-testid', 'voice-call-speed');
  spdBtn.textContent = '1.0x';
  const colBtn = makeEl('button');
  colBtn.setAttribute('data-testid', 'voice-call-collapse');
  const sep = makeEl('span');
  const endBtn = makeEl('button');
  endBtn.setAttribute('data-testid', 'voice-call-end');
  endBtn.textContent = 'End';
  btnGroup.appendChild(micBtn);
  btnGroup.appendChild(spkBtn);
  btnGroup.appendChild(spdBtn);
  btnGroup.appendChild(colBtn);
  btnGroup.appendChild(sep);
  btnGroup.appendChild(endBtn);

  controls.appendChild(leftInfo);
  controls.appendChild(btnGroup);
  headerPad.appendChild(controls);

  const repliesEl = makeEl('div');
  repliesEl.setAttribute('data-testid', 'live-docked-replies');
  repliesEl.textContent = '正在聆听，您可以随时提问。';

  liveDocked.appendChild(headerPad);
  liveDocked.appendChild(repliesEl);
  srWrap.appendChild(sr1);
  srWrap.appendChild(sr2);
  srWrap.appendChild(liveDocked);
  voiceSlot.appendChild(srWrap);

  const composer = makeEl('div');
  composer.id = 'antigravity.agentSidePanelInputBox';
  const msgInput = makeEl('div');
  msgInput.setAttribute('aria-label', 'Message input');
  const footer = makeEl('div');
  footer.className = 'agy-composer-footer';
  composer.appendChild(msgInput);
  composer.appendChild(footer);

  inputBox.appendChild(voiceSlot);
  inputBox.appendChild(composer);
  doc.body.appendChild(inputBox);

  const det0 = api.findVoiceCallBar(doc);
  assert.ok(det0);
  assert.equal(det0.hostContainer, voiceSlot);
  assert.equal(det0.barEl, controls);
  assert.equal(det0.micBtn, micBtn);
  assert.equal(det0.speakerBtn, spkBtn);
  assert.equal(det0.expandBtn, colBtn);
  assert.equal(det0.endBtn, endBtn);
  assert.equal(det0.timerText, '0:08');

  let running = false;
  const ctl = api.createVoiceOrbController({
    doc,
    win,
    isDestroyed: () => false,
    getEnabled: () => true,
    getLang: () => 'zh-CN',
    hasRunningTurn: () => running,
  });

  assert.equal(ctl.sync(), true);
  assert.equal(voiceSlot.getAttribute(api.HIDDEN_ATTR), '1');
  assert.equal(composer.hasAttribute(api.HIDDEN_ATTR), false);
  const orb = doc.querySelector(`[data-testid="${api.ORB_ROOT_TESTID}"]`);
  assert.equal(orb.getAttribute('data-mode'), 'listening');
  assert.equal(doc.querySelector('.ag-cmp-voice-timer').textContent, '0:08');

  // User starts speaking with concatenated "You1:00" and transcript words like "思考" / "回复中":
  // must stay mounted, keep voiceSlot hidden, parse timer 1:00, and remain in listening mode!
  speakerTimerSpan.textContent = 'You1:00';
  repliesEl.textContent = '帮我思考一下回复中的内容';
  assert.equal(ctl.sync(), true);
  assert.equal(voiceSlot.getAttribute(api.HIDDEN_ATTR), '1');
  assert.equal(composer.hasAttribute(api.HIDDEN_ATTR), false);
  assert.equal(doc.querySelector('.ag-cmp-voice-timer').textContent, '1:00');
  assert.equal(orb.getAttribute('data-mode'), 'listening');

  // Only when turn actually runs does user state switch to thinking.
  running = true;
  assert.equal(ctl.sync(), true);
  assert.equal(orb.getAttribute('data-mode'), 'thinking');

  // AI starts speaking ("Antigravity1:15"): switches to speaking while voiceSlot remains locked hidden.
  running = false;
  speakerTimerSpan.textContent = 'Antigravity1:15';
  repliesEl.textContent = '好的，我现在开始处理。';
  assert.equal(ctl.sync(), true);
  assert.equal(voiceSlot.getAttribute(api.HIDDEN_ATTR), '1');
  assert.equal(doc.querySelector('.ag-cmp-voice-timer').textContent, '1:15');
  assert.equal(orb.getAttribute('data-mode'), 'speaking');

  ctl.destroy();
  assert.equal(activeRafs.size, 0);
});

test('voice orb preserves button SVG across syncs, suppresses post-drag click, toggles pill while hovered, and uses off-screen hiding CSS', () => {
  const { doc, win, makeEl, api } = createOrbDomEnv();

  const voiceSlot = makeEl('div');
  voiceSlot.setAttribute('data-testid', 'voice-teleprompter-slot');
  const controls = makeEl('div');
  controls.setAttribute('data-testid', 'voice-call-controls');
  const whoTimer = makeEl('span');
  whoTimer.textContent = 'Antigravity0:04';
  const micBtn = makeEl('button');
  micBtn.setAttribute('data-testid', 'voice-mute-button');
  const spkBtn = makeEl('button');
  spkBtn.setAttribute('data-testid', 'voice-call-agent-mute');
  const endBtn = makeEl('button');
  endBtn.setAttribute('data-testid', 'voice-call-end');
  endBtn.textContent = 'End';
  controls.appendChild(whoTimer);
  controls.appendChild(micBtn);
  controls.appendChild(spkBtn);
  controls.appendChild(endBtn);
  voiceSlot.appendChild(controls);
  doc.body.appendChild(voiceSlot);

  const ctl = api.createVoiceOrbController({
    doc,
    win,
    isDestroyed: () => false,
    getEnabled: () => true,
    getLang: () => 'en',
    hasRunningTurn: () => false,
  });

  assert.equal(ctl.sync(), true);
  const orb = doc.querySelector(`[data-testid="${api.ORB_ROOT_TESTID}"]`);
  const orbBtn = doc.querySelector('[data-testid="ag-cmp-voice-orb-trigger"]');
  const pill = doc.querySelector('[data-testid="ag-cmp-voice-pill"]');
  const micBtnEl = doc.querySelector('[data-testid="ag-cmp-voice-mic"]');
  const spkBtnEl = doc.querySelector('[data-testid="ag-cmp-voice-speaker"]');

  const firstMicSvg = micBtnEl.children[0];
  const firstSpkSvg = spkBtnEl.children[0];
  assert.ok(firstMicSvg && firstSpkSvg);

  // Repeated sync ticks must preserve exact SVG node identity when mute states do not change.
  whoTimer.textContent = 'Antigravity0:05';
  ctl.sync();
  whoTimer.textContent = 'Antigravity0:06';
  ctl.sync();
  assert.equal(micBtnEl.children[0], firstMicSvg);
  assert.equal(spkBtnEl.children[0], firstSpkSvg);

  // Toggling native aria-pressed updates SVG and data-active cleanly.
  micBtn.setAttribute('aria-pressed', 'true');
  spkBtn.setAttribute('aria-pressed', 'true');
  ctl.sync();
  assert.notEqual(micBtnEl.children[0], firstMicSvg);
  assert.notEqual(spkBtnEl.children[0], firstSpkSvg);
  assert.equal(micBtnEl.getAttribute('data-active'), '1');
  assert.equal(spkBtnEl.getAttribute('data-active'), '1');

  // Base UI data-pressed="" and Lucide MicOff SVG slash lines also count as muted.
  micBtn.removeAttribute('aria-pressed');
  micBtn.setAttribute('data-pressed', '');
  ctl.sync();
  assert.equal(micBtnEl.getAttribute('data-active'), '1');

  micBtn.removeAttribute('data-pressed');
  const slashLine = makeEl('line');
  slashLine.setAttribute('x1', '2');
  slashLine.setAttribute('y1', '2');
  slashLine.setAttribute('x2', '22');
  slashLine.setAttribute('y2', '22');
  micBtn.appendChild(slashLine);
  ctl.sync();
  assert.equal(micBtnEl.getAttribute('data-active'), '1');

  micBtn.setAttribute('aria-pressed', 'false');
  ctl.sync();
  assert.equal(micBtnEl.getAttribute('data-active'), '0');

  // Hover opens pill; clicking orb while hovered gives explicit close/open toggle feedback.
  orb.dispatchEvent({ type: 'mouseenter' });
  assert.equal(pill.getAttribute('data-open'), '1');
  orbBtn.click();
  assert.equal(pill.getAttribute('data-open'), '0');
  orbBtn.click();
  assert.equal(pill.getAttribute('data-open'), '1');

  // Dragging suppresses the immediate post-pointerup click so pill open state does not accidentally flip.
  const openBeforeDrag = pill.getAttribute('data-open');
  orbBtn.dispatchEvent({ type: 'pointerdown', button: 0, clientX: 100, clientY: 100 });
  win.dispatchEvent({ type: 'pointermove', clientX: 140, clientY: 120 });
  win.dispatchEvent({ type: 'pointerup' });
  orbBtn.click();
  assert.equal(pill.getAttribute('data-open'), openBeforeDrag);

  // Off-screen hiding CSS must avoid display:none and visibility:hidden so forwarded native clicks stay live,
  // and clean native bar must hide live-docked-replies captions.
  const css = readFileSync(resolve(ROOT, 'src', 'renderer', 'styles.css'), 'utf8');
  const match = css.match(/\[data-ag-cmp-voice-hidden="1"\]\s*\{([\s\S]*?)\}/);
  assert.ok(match, 'voice-hidden CSS block must exist');
  const block = match[1];
  assert.ok(block.includes('clip-path: inset(50%)'));
  assert.ok(block.includes('opacity: 0'));
  assert.ok(block.includes('position: fixed'));
  assert.equal(/display\s*:\s*none/i.test(block), false);
  assert.equal(/visibility\s*:\s*hidden/i.test(block), false);
  assert.ok(css.includes('[data-ag-cmp-voice-clean="1"] [data-testid="live-docked-replies"]'));

  ctl.destroy();
});

test('voice orb thinking mode renders feather-light Ink/Prussian blue constellation with organic curl and fine spores (no fuzzy halo)', () => {
  const env = createOrbDomEnv();
  const pts = env.api.createOrbParticles(92);
  for (const p of pts) {
    assert.ok(Math.abs(Math.hypot(p.tx, p.ty, p.tz) - 0.96) < 1e-4);
    assert.ok(Number.isFinite(p.ux) && Number.isFinite(p.vx) && Number.isFinite(p.freqA));
  }

  const ctl = env.api.createVoiceOrbController({
    doc: env.doc,
    win: env.win,
    isDestroyed: () => false,
    getEnabled: () => true,
    getLang: () => 'zh-CN',
  });
  ctl.setPreviewMode('thinking');

  // Advance 25 rAF ticks so thinkMix blends toward 1.0 cleanly.
  let ts = 1000;
  for (let i = 0; i < 25; i++) {
    const first = env.activeRafs.entries().next();
    if (first.done) break;
    const [id, fn] = first.value;
    env.activeRafs.delete(id);
    ts += 32;
    fn(ts);
  }

  // Must NOT draw any darker circular radial-gradient smear behind the sphere.
  assert.equal(env.gradientRecords.length, 0);

  // Snapshot final frame cleanly.
  env.arcRecords.length = 0;
  env.fillStyles.length = 0;
  const next = env.activeRafs.entries().next();
  assert.equal(next.done, false);
  env.activeRafs.delete(next.value[0]);
  next.value[1](ts + 32);

  // 92 sphere particles + scattered fine outward-breathing spores.
  assert.ok(env.arcRecords.length > 92, `expected >92 arcs (sphere + fine spores), got ${env.arcRecords.length}`);
  const fineOuterSpores = env.arcRecords.filter((a) => a.r < 0.72 && Math.hypot(a.x - 48, a.y - 48) > 19);
  assert.ok(fineOuterSpores.length >= 10, 'fine scattered spores breathe gently outside the sphere on clean background');

  const rgbaMatch = env.fillStyles.find((s) => /^rgba\((\d+),\s*(\d+),\s*(\d+),/.test(s));
  assert.ok(rgbaMatch, 'sphere uses rgba fill colors');
  const [, rStr, gStr, bStr] = rgbaMatch.match(/^rgba\((\d+),\s*(\d+),\s*(\d+),/);
  assert.ok(Number(bStr) > Number(rStr) && Number(bStr) > Number(gStr), 'palette stays ink/Prussian blue dominant');

  ctl.destroy();
  assert.equal(env.activeRafs.size, 0);
});

test('voice orb ambient mode mounts bottom aura, top-center 3-dot capsule, mutual exclusion, and cleans up on switch or hangup', () => {
  const env = createOrbDomEnv();

  const convView = env.makeEl('div');
  convView.setAttribute('data-testid', 'conversation-view');
  const existingMsg = env.makeEl('div');
  convView.appendChild(existingMsg);

  const voiceSlot = env.makeEl('div');
  voiceSlot.setAttribute('data-testid', 'voice-teleprompter-slot');
  const controls = env.makeEl('div');
  controls.setAttribute('data-testid', 'voice-call-controls');
  const whoTimer = env.makeEl('span');
  whoTimer.textContent = 'Antigravity0:08';
  const micBtn = env.makeEl('button');
  micBtn.setAttribute('data-testid', 'voice-mute-button');
  const spkBtn = env.makeEl('button');
  spkBtn.setAttribute('data-testid', 'voice-call-agent-mute');
  const endBtn = env.makeEl('button');
  endBtn.setAttribute('data-testid', 'voice-call-end');
  endBtn.textContent = 'End';
  const repliesEl = env.makeEl('div');
  repliesEl.setAttribute('data-testid', 'live-docked-replies');
  repliesEl.textContent = '正在聆听';
  controls.appendChild(whoTimer);
  controls.appendChild(micBtn);
  controls.appendChild(spkBtn);
  controls.appendChild(endBtn);
  voiceSlot.appendChild(controls);
  voiceSlot.appendChild(repliesEl);

  const composer = env.makeEl('div');
  composer.setAttribute('data-testid', 'agent-input-box');
  composer.getBoundingClientRect = () => ({ left: 320, top: 660, width: 640, height: 110 });

  convView.appendChild(voiceSlot);
  convView.appendChild(composer);
  env.doc.body.appendChild(convView);

  let visualMode = 'ambient';
  const ctl = env.api.createVoiceOrbController({
    doc: env.doc,
    win: env.win,
    isDestroyed: () => false,
    getEnabled: () => true,
    getVisualMode: () => visualMode,
    getLang: () => 'zh-CN',
    hasRunningTurn: () => false,
  });

  assert.equal(ctl.sync(), true);
  assert.equal(env.doc.documentElement.getAttribute(env.api.AMBIENT_ATTR), '1');

  const orb = env.doc.querySelector(`[data-testid="${env.api.ORB_ROOT_TESTID}"]`);
  const pill = env.doc.querySelector('[data-testid="ag-cmp-voice-pill"]');
  const ambient = env.doc.querySelector(`[data-testid="${env.api.AMBIENT_TESTID}"]`);
  const dotsWrap = env.doc.querySelector('[data-testid="ag-cmp-voice-dots"]');

  assert.ok(orb && pill && ambient && dotsWrap);
  assert.equal(orb.getAttribute('data-visual'), 'ambient');
  assert.equal(pill.getAttribute('data-side'), 'top');
  assert.equal(orb.style.left, '640px');
  assert.equal(orb.style.top, '624px');
  assert.equal(convView.firstChild, ambient);
  assert.equal(ambient.getAttribute('data-scope'), 'conv');
  assert.equal(dotsWrap.children.length, 3);
  assert.equal(ctl.getDebugState().visualMode, 'ambient');
  assert.equal(ctl.getDebugState().ambientMounted, true);

  // Dragging is disabled in ambient mode.
  const orbBtn = env.doc.querySelector('[data-testid="ag-cmp-voice-orb-trigger"]');
  orbBtn.dispatchEvent({ type: 'pointerdown', button: 0, clientX: 640, clientY: 624 });
  env.win.dispatchEvent({ type: 'pointermove', clientX: 500, clientY: 500 });
  env.win.dispatchEvent({ type: 'pointerup' });
  assert.equal(orb.style.left, '640px');

  // Gemini Live speaking steps GPU transforms & wave dots cleanly without drawing 3D canvas particles.
  repliesEl.textContent = '你好，鲍鱼。';
  ctl.sync();
  env.arcRecords.length = 0;
  let ts = 1000;
  for (let i = 0; i < 8; i++) {
    const first = env.activeRafs.entries().next();
    if (first.done) break;
    const [id, fn] = first.value;
    env.activeRafs.delete(id);
    ts += 32;
    fn(ts);
  }
  assert.equal(env.arcRecords.length, 0);
  const wash = env.doc.querySelector('.ag-cmp-voice-ambient-wash');
  assert.ok(wash.style.transform.includes('translate3d(') && Number(wash.style.opacity) > 0);
  assert.ok(dotsWrap.children[0].style.transform.includes('translate3d('));

  // Switching live back to Orb unmounts ambient aura & clears html mutual exclusion flag.
  visualMode = 'orb';
  ctl.sync();
  assert.equal(orb.getAttribute('data-visual'), 'orb');
  assert.equal(env.doc.documentElement.hasAttribute(env.api.AMBIENT_ATTR), false);
  assert.equal(env.doc.querySelector(`[data-testid="${env.api.AMBIENT_TESTID}"]`), null);

  // Switching back to Ambient and then ending call stops rAF and clears ambient cleanly.
  visualMode = 'ambient';
  ctl.sync();
  assert.equal(env.doc.documentElement.getAttribute(env.api.AMBIENT_ATTR), '1');
  voiceSlot.remove();
  assert.equal(ctl.sync(), false);
  assert.equal(env.doc.documentElement.hasAttribute(env.api.AMBIENT_ATTR), false);
  assert.equal(env.doc.querySelector(`[data-testid="${env.api.AMBIENT_TESTID}"]`), null);
  assert.equal(env.activeRafs.size, 0);

  // Verify mutual exclusion rule, GPU-only aura styles, and dialog-yielding z-index on .ag-cmp-voice-root.
  const css = readFileSync(resolve(ROOT, 'src', 'renderer', 'styles.css'), 'utf8');
  assert.ok(css.includes('html[data-ag-cmp-voice-ambient="1"] .ag-cs-conv-aura-host'));
  const rootMatch = css.match(/\.ag-cmp-voice-root\s*\{([\s\S]*?)\}/);
  assert.ok(rootMatch, '.ag-cmp-voice-root block must exist');
  const zMatch = rootMatch[1].match(/z-index\s*:\s*(\d+)/);
  assert.ok(zMatch && Number(zMatch[1]) < 50, 'voice root z-index must yield beneath native modals');
  assert.ok(css.includes('body:has([role="dialog"]') && css.includes('.ag-cmp-voice-root'));
  const ambBlock = css.slice(css.indexOf('.ag-cmp-voice-ambient {'), css.indexOf('.ag-cmp-voice-dots {'));
  assert.equal(/filter\s*:\s*blur/i.test(ambBlock), false);
});

test('ambient 3-dot wave remains phase-continuous across thinking/speaking transitions after long uptime (>180s)', () => {
  const env = createOrbDomEnv();
  const ctl = env.api.createVoiceOrbController({
    doc: env.doc,
    win: env.win,
    isDestroyed: () => false,
    getEnabled: () => true,
    getVisualMode: () => 'ambient',
    getLang: () => 'zh-CN',
  });

  const stepOne = (dtMs) => {
    const first = env.activeRafs.entries().next();
    assert.equal(first.done, false);
    const [id, fn] = first.value;
    env.activeRafs.delete(id);
    ts += dtMs;
    fn(ts);
  };

  const readDotYs = () => {
    const dots = env.doc.querySelector('[data-testid="ag-cmp-voice-dots"]').children;
    return dots.map((d) => {
      const m = String(d.style.transform || '').match(/translate3d\(0,\s*([-\d.]+)px,\s*0\)/);
      assert.ok(m, `expected translate3d transform, got ${d.style.transform}`);
      return Number(m[1]);
    });
  };

  let ts = 1000;
  ctl.setPreviewMode('listening');
  // Advance past 190s uptime (dt clamped to 50ms per frame -> 3850 frames).
  for (let i = 0; i < 3850; i++) stepOne(50);

  let prevYs = readDotYs();
  let maxDelta = 0;
  for (const mode of ['thinking', 'speaking', 'listening', 'thinking']) {
    ctl.setPreviewMode(mode);
    for (let f = 0; f < 30; f++) {
      stepOne(16);
      const curYs = readDotYs();
      for (let idx = 0; idx < 3; idx++) {
        maxDelta = Math.max(maxDelta, Math.abs(curYs[idx] - prevYs[idx]));
      }
      prevYs = curYs;
    }
  }
  assert.ok(maxDelta < 0.6, `expected smooth <=0.6px wave delta per 16ms frame, got ${maxDelta.toFixed(3)}px`);

  ctl.destroy();
  assert.equal(env.activeRafs.size, 0);
});
