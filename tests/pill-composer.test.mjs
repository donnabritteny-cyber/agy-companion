import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import test from 'node:test';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

function createPillDomEnv() {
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

  let docRef = null;
  function makeEl(tagName) {
    const attrs = new Map();
    const customProps = new Map();
    let _text = '';
    const el = {
      tagName: tagName.toUpperCase(),
      id: '',
      className: '',
      hidden: false,
      offsetWidth: 100,
      offsetHeight: 36,
      children: [],
      parentElement: null,
      style: {
        setProperty(k, v) {
          customProps.set(k, String(v));
        },
        getPropertyValue(k) {
          return customProps.get(k) || '';
        },
        removeProperty(k) {
          customProps.delete(k);
        },
      },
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
      appendChild(child) {
        if (child.parentElement) child.remove();
        child.parentElement = el;
        el.children.push(child);
        return child;
      },
      remove() {
        if (el.parentElement) {
          el.parentElement.children = el.parentElement.children.filter((c) => c !== el);
          el.parentElement = null;
        }
      },
      closest(sel) {
        for (let cur = el; cur; cur = cur.parentElement) {
          if (matchSelector(cur, sel)) return cur;
        }
        return null;
      },
      contains(target) {
        for (let cur = target; cur; cur = cur.parentElement) {
          if (cur === el) return true;
        }
        return false;
      },
      querySelector: (sel) => findFirst(el, sel),
      querySelectorAll: (sel) => findAll(el, sel),
      getBoundingClientRect: () => ({ left: 0, top: 0, width: el.offsetWidth, height: el.offsetHeight }),
    };
    return el;
  }

  const html = makeEl('html');
  const body = makeEl('body');
  html.appendChild(body);
  const doc = {
    documentElement: html,
    body,
    querySelector: (sel) => findFirst(body, sel),
    querySelectorAll: (sel) => findAll(body, sel),
  };
  docRef = doc;

  const resizeInstances = [];
  class MockResizeObserver {
    constructor(cb) {
      this.cb = cb;
      this.observed = [];
      this.disconnected = false;
      resizeInstances.push(this);
    }
    observe(target) {
      this.observed.push(target);
    }
    disconnect() {
      this.disconnected = true;
    }
  }

  const dispatchedEvents = [];
  class MockEvent {
    constructor(type) {
      this.type = type;
    }
  }
  const win = {
    ResizeObserver: MockResizeObserver,
    Event: MockEvent,
    dispatchEvent(ev) {
      dispatchedEvents.push(ev);
      return true;
    },
  };
  const box = { globalThis: {}, document: doc, window: win, ResizeObserver: MockResizeObserver };
  box.globalThis = box;
  vm.runInNewContext(readFileSync(resolve(ROOT, 'src', 'renderer', 'pill-composer.js'), 'utf8'), box);

  return { doc, win, makeEl, resizeInstances, dispatchedEvents, api: box.__agCompanionPillComposer };
}

test('pill-composer tags live composer in-place, tracks multiline & attachments, ignores voice card, and cleans up', () => {
  const { doc, makeEl, resizeInstances, api } = createPillDomEnv();

  const inputBox = makeEl('div');
  inputBox.setAttribute('data-testid', 'agent-input-box');
  const sidePanel = makeEl('div');
  sidePanel.id = 'antigravity.agentSidePanelInputBox';
  inputBox.appendChild(sidePanel);

  // Voice panel inside agent-input-box shares .surface-composer-card class but must be ignored.
  const voiceCard = makeEl('div');
  voiceCard.className = 'surface-composer-card';
  voiceCard.setAttribute('data-ag-cmp-voice-hidden', '1');
  const voiceControls = makeEl('div');
  voiceControls.setAttribute('data-testid', 'voice-call-controls');
  voiceCard.appendChild(voiceControls);
  sidePanel.appendChild(voiceCard);

  // Real composer card
  const card = makeEl('div');
  card.className = 'surface-composer-card';
  const editorWrap = makeEl('div');
  editorWrap.className = 'relative w-full';
  editorWrap.offsetHeight = 36;
  const lexical = makeEl('div');
  lexical.setAttribute('data-lexical-editor', 'true');
  lexical.setAttribute('aria-label', 'Message input');
  lexical.textContent = '单行输入';
  editorWrap.appendChild(lexical);

  const footer = makeEl('div');
  footer.className = 'agy-composer-footer';
  footer.offsetHeight = 26;

  const leftGroup = makeEl('div');
  const plusBtn = makeEl('button');
  plusBtn.setAttribute('aria-haspopup', 'menu');
  plusBtn.textContent = '+';
  const modelBtn = makeEl('button');
  modelBtn.setAttribute('data-testid', 'model-selector-trigger');
  modelBtn.setAttribute('aria-haspopup', 'menu');
  const permBtn = makeEl('button');
  permBtn.setAttribute('data-testid', 'permissions-selector-trigger');
  permBtn.setAttribute('aria-haspopup', 'menu');
  leftGroup.appendChild(plusBtn);
  leftGroup.appendChild(modelBtn);
  leftGroup.appendChild(permBtn);

  const rightGroup = makeEl('div');
  rightGroup.offsetWidth = 74;
  const micBtn = makeEl('button');
  micBtn.setAttribute('data-testid', 'voice-start-button');
  const sendBtn = makeEl('button');
  sendBtn.setAttribute('data-testid', 'send-button');
  rightGroup.appendChild(micBtn);
  rightGroup.appendChild(sendBtn);

  footer.appendChild(leftGroup);
  footer.appendChild(rightGroup);
  card.appendChild(editorWrap);
  card.appendChild(footer);
  sidePanel.appendChild(card);
  doc.body.appendChild(inputBox);

  let enabled = false;
  const ctl = api.createPillComposerController({
    doc,
    isDestroyed: () => false,
    getEnabled: () => enabled,
  });

  // Disabled initially -> does not touch DOM or attributes.
  assert.equal(ctl.sync(), false);
  assert.equal(doc.documentElement.hasAttribute(api.ROOT_ATTR), false);
  assert.equal(card.hasAttribute(api.CARD_ATTR), false);

  // Enable -> tags all native targets in place without detaching React children.
  enabled = true;
  assert.equal(ctl.sync(), true);
  assert.equal(doc.documentElement.getAttribute(api.ROOT_ATTR), '1');
  assert.equal(card.getAttribute(api.CARD_ATTR), '1');
  assert.equal(editorWrap.getAttribute(api.EDITOR_ATTR), '1');
  assert.equal(footer.getAttribute(api.FOOTER_ATTR), '1');
  assert.equal(plusBtn.getAttribute(api.PLUS_ATTR), '1');
  assert.equal(rightGroup.getAttribute(api.ACTIONS_ATTR), '1');
  assert.equal(modelBtn.hasAttribute(api.PLUS_ATTR), false);
  assert.equal(voiceCard.hasAttribute(api.CARD_ATTR), false);
  assert.equal(card.style.getPropertyValue('--ag-cmp-pill-footer-h'), '32px');
  assert.equal(card.style.getPropertyValue('--ag-cmp-pill-right-pad'), '92px');
  assert.equal(card.hasAttribute(api.MULTI_ATTR), false);
  assert.equal(resizeInstances.length, 1);

  // Multiline height triggers multi attribute; attachment triggers attach + multi.
  editorWrap.offsetHeight = 72;
  resizeInstances[0].cb();
  assert.equal(card.getAttribute(api.MULTI_ATTR), '1');
  editorWrap.offsetHeight = 36;
  const attachRow = makeEl('div');
  attachRow.offsetHeight = 28;
  attachRow.textContent = 'image.png';
  card.appendChild(attachRow);
  ctl.sync();
  assert.equal(card.getAttribute(api.ATTACH_ATTR), '1');
  assert.equal(card.getAttribute(api.MULTI_ATTR), '1');

  // Disabling cleans up all attributes, inline vars, and disconnects ResizeObserver.
  enabled = false;
  assert.equal(ctl.sync(), false);
  assert.equal(doc.documentElement.hasAttribute(api.ROOT_ATTR), false);
  assert.equal(card.hasAttribute(api.CARD_ATTR), false);
  assert.equal(card.hasAttribute(api.MULTI_ATTR), false);
  assert.equal(card.hasAttribute(api.ATTACH_ATTR), false);
  assert.equal(editorWrap.hasAttribute(api.EDITOR_ATTR), false);
  assert.equal(footer.hasAttribute(api.FOOTER_ATTR), false);
  assert.equal(plusBtn.hasAttribute(api.PLUS_ATTR), false);
  assert.equal(rightGroup.hasAttribute(api.ACTIONS_ATTR), false);
  assert.equal(card.style.getPropertyValue('--ag-cmp-pill-footer-h'), '');
  assert.equal(card.style.getPropertyValue('--ag-cmp-pill-right-pad'), '');
  assert.equal(resizeInstances[0].disconnected, true);

  ctl.destroy();
});

test('styles.css defines high-specificity Scheme A pill composer rules and sky-blue send button', () => {
  const css = readFileSync(resolve(ROOT, 'src', 'renderer', 'styles.css'), 'utf8');
  assert.ok(css.includes('html:not(#_)[data-ag-cmp-pill-composer="1"] [data-ag-cmp-pill-card="1"]'));
  assert.ok(css.includes('flex-direction: column !important'));
  assert.ok(css.includes('justify-content: center !important'));
  assert.ok(css.includes('padding: 11px var(--ag-cmp-pill-right-pad, 92px) 11px 46px !important'));
  assert.ok(css.includes('padding: 13px 16px 51px 16px !important'));
  assert.ok(css.includes('padding-top: 1px !important'));
  assert.ok(css.includes('top: 1px !important'));
  assert.ok(css.includes('[data-testid="agent-input-box"] .surface-composer-card:not([data-ag-cmp-voice-hidden="1"])'));
  assert.ok(css.includes('[data-ag-cmp-pill-attach-tray="1"]'));
  assert.ok(css.includes('[data-ag-cmp-pill-editable="1"]'));
  assert.ok(css.includes('[contenteditable="true"]'));
  assert.ok(css.includes('gap: 0 !important'));
  assert.ok(css.includes(':is(p, div)'));
  assert.ok(css.includes('[data-ag-cmp-pill-card="1"] > [data-mascot-stage="true"]'));
  assert.ok(css.includes('bottom: calc(100% - 2px) !important'));
  assert.ok(css.includes('border-radius: 26px !important'));
  assert.ok(css.includes('p.pointer-events-none'));
  assert.ok(css.includes('#9ED5FF'));
  assert.ok(css.includes('#3898F5'));
  assert.ok(css.includes('border-radius: 9999px !important'));
});

test('pill-composer handles nested inner editor wrappers, internal image tray, right permissions button, and wrap hysteresis', () => {
  const { doc, makeEl, resizeInstances, api } = createPillDomEnv();

  const card = makeEl('div');
  card.className = 'surface-composer-card';

  const editorWrap = makeEl('div');
  editorWrap.className = 'relative w-full';
  editorWrap.offsetHeight = 50;

  const innerWrap = makeEl('div');
  innerWrap.className = 'relative';
  innerWrap.offsetHeight = 24;

  const lexical = makeEl('div');
  lexical.setAttribute('data-lexical-editor', 'true');
  lexical.setAttribute('aria-label', 'Message input');
  lexical.offsetHeight = 24;

  const placeholder = makeEl('p');
  placeholder.className = 'pointer-events-none top-2 pt-2';
  placeholder.textContent = '描述任务或提出问题';
  placeholder.offsetHeight = 24;

  const directPlaceholder = makeEl('p');
  directPlaceholder.className = 'pointer-events-none';
  directPlaceholder.textContent = '';

  innerWrap.appendChild(lexical);
  innerWrap.appendChild(placeholder);
  editorWrap.appendChild(innerWrap);
  editorWrap.appendChild(directPlaceholder);

  const footer = makeEl('div');
  footer.className = 'agy-composer-footer';
  footer.offsetHeight = 26;

  const leftGroup = makeEl('div');
  const plusBtn = makeEl('button');
  plusBtn.setAttribute('aria-haspopup', 'menu');
  plusBtn.textContent = '+';
  const modelBtn = makeEl('button');
  modelBtn.setAttribute('data-testid', 'model-selector-trigger');
  leftGroup.appendChild(plusBtn);
  leftGroup.appendChild(modelBtn);

  const rightGroup = makeEl('div');
  rightGroup.offsetWidth = 148;
  const permBtn = makeEl('button');
  permBtn.setAttribute('data-testid', 'permissions-selector-trigger');
  permBtn.textContent = '极速';
  const micBtn = makeEl('button');
  micBtn.setAttribute('data-testid', 'voice-start-button');
  const sendBtn = makeEl('button');
  sendBtn.setAttribute('data-testid', 'send-button');
  rightGroup.appendChild(permBtn);
  rightGroup.appendChild(micBtn);
  rightGroup.appendChild(sendBtn);

  footer.appendChild(leftGroup);
  footer.appendChild(rightGroup);
  card.appendChild(editorWrap);
  card.appendChild(footer);
  doc.body.appendChild(card);

  let enabled = true;
  const ctl = api.createPillComposerController({
    doc,
    isDestroyed: () => false,
    getEnabled: () => enabled,
  });

  assert.equal(ctl.sync(), true);
  assert.equal(lexical.getAttribute(api.EDITABLE_ATTR), '1');
  assert.equal(innerWrap.getAttribute(api.EDITOR_SLOT_ATTR), '1');
  assert.equal(innerWrap.getAttribute(api.EDITOR_INNER_ATTR), '1');
  assert.equal(innerWrap.hasAttribute(api.ATTACH_TRAY_ATTR), false);
  assert.equal(placeholder.hasAttribute(api.ATTACH_TRAY_ATTR), false);
  assert.equal(directPlaceholder.hasAttribute(api.ATTACH_TRAY_ATTR), false);
  assert.equal(rightGroup.getAttribute(api.ACTIONS_ATTR), '1');
  assert.equal(permBtn.parentElement, rightGroup);
  assert.equal(card.hasAttribute(api.MULTI_ATTR), false);
  assert.equal(card.hasAttribute(api.ATTACH_ATTR), false);

  // ResizeObserver also observes lexical directly for soft-wrap detection.
  assert.ok(resizeInstances[0].observed.includes(lexical));

  // Internal image thumbnail tray inside editorWrap triggers ATTACH_TRAY_ATTR + ATTACH_ATTR + MULTI_ATTR.
  const attachTray = makeEl('div');
  attachTray.offsetHeight = 64;
  attachTray.appendChild(makeEl('img'));
  attachTray.appendChild(makeEl('img'));
  editorWrap.appendChild(attachTray);
  ctl.sync();
  assert.equal(attachTray.getAttribute(api.ATTACH_TRAY_ATTR), '1');
  assert.equal(card.getAttribute(api.ATTACH_ATTR), '1');
  assert.equal(card.getAttribute(api.MULTI_ATTR), '1');

  // Clearing thumbnails inside persistent tray removes ATTACH_TRAY_ATTR, ATTACH_ATTR, and collapses MULTI_ATTR.
  attachTray.textContent = '';
  attachTray.offsetHeight = 0;
  ctl.sync();
  assert.equal(attachTray.hasAttribute(api.ATTACH_TRAY_ATTR), false);
  assert.equal(card.hasAttribute(api.ATTACH_ATTR), false);
  assert.equal(card.hasAttribute(api.MULTI_ATTR), false);

  // Removing tray node entirely also collapses card cleanly.
  attachTray.appendChild(makeEl('img'));
  attachTray.offsetHeight = 64;
  ctl.sync();
  assert.equal(attachTray.getAttribute(api.ATTACH_TRAY_ATTR), '1');
  attachTray.remove();
  ctl.sync();
  assert.equal(card.hasAttribute(api.ATTACH_ATTR), false);
  assert.equal(card.hasAttribute(api.MULTI_ATTR), false);

  // Soft-wrap hysteresis: 30 chars triggers multiline at 48px, stays multi when widened pill drops height back to 24px.
  lexical.textContent = 'a'.repeat(30);
  lexical.offsetHeight = 48;
  ctl.sync();
  assert.equal(card.getAttribute(api.MULTI_ATTR), '1');

  lexical.offsetHeight = 24;
  ctl.sync();
  assert.equal(card.getAttribute(api.MULTI_ATTR), '1');

  // Clearing text collapses cleanly back to single-line pill.
  lexical.textContent = '';
  ctl.sync();
  assert.equal(card.hasAttribute(api.MULTI_ATTR), false);

  // Re-attach then disable cleans up all attributes including slot/inner/tray.
  editorWrap.appendChild(attachTray);
  ctl.sync();
  assert.equal(attachTray.getAttribute(api.ATTACH_TRAY_ATTR), '1');

  enabled = false;
  assert.equal(ctl.sync(), false);
  assert.equal(lexical.hasAttribute(api.EDITABLE_ATTR), false);
  assert.equal(innerWrap.hasAttribute(api.EDITOR_SLOT_ATTR), false);
  assert.equal(innerWrap.hasAttribute(api.EDITOR_INNER_ATTR), false);
  assert.equal(attachTray.hasAttribute(api.ATTACH_TRAY_ATTR), false);
  assert.equal(card.hasAttribute(api.CARD_ATTR), false);
  assert.equal(card.hasAttribute(api.ATTACH_ATTR), false);
  assert.equal(card.hasAttribute(api.MULTI_ATTR), false);

  ctl.destroy();
});

test('pill-composer tags generic contenteditable without data-lexical-editor and nudges resize once per activation', () => {
  const { doc, makeEl, dispatchedEvents, api } = createPillDomEnv();

  const card = makeEl('div');
  card.className = 'surface-composer-card';
  const editorWrap = makeEl('div');
  editorWrap.className = 'relative w-full';
  const editable = makeEl('div');
  editable.setAttribute('contenteditable', 'true');
  editable.setAttribute('aria-label', 'Message input');
  editable.offsetHeight = 26;
  editorWrap.appendChild(editable);

  const footer = makeEl('div');
  footer.className = 'agy-composer-footer';
  const sendBtn = makeEl('button');
  sendBtn.setAttribute('data-testid', 'send-button');
  footer.appendChild(sendBtn);
  card.appendChild(editorWrap);
  card.appendChild(footer);
  doc.body.appendChild(card);

  let enabled = true;
  const ctl = api.createPillComposerController({
    doc,
    isDestroyed: () => false,
    getEnabled: () => enabled,
  });

  // First activation dispatches one resize nudge; subsequent syncs do not repeat.
  assert.equal(ctl.sync(), true);
  assert.equal(editable.getAttribute(api.EDITABLE_ATTR), '1');
  assert.equal(dispatchedEvents.filter((e) => e.type === 'resize').length, 1);

  assert.equal(ctl.sync(), true);
  assert.equal(dispatchedEvents.filter((e) => e.type === 'resize').length, 1);

  // Disabling strips EDITABLE_ATTR; re-enabling triggers another one-shot resize nudge.
  enabled = false;
  assert.equal(ctl.sync(), false);
  assert.equal(editable.hasAttribute(api.EDITABLE_ATTR), false);

  enabled = true;
  assert.equal(ctl.sync(), true);
  assert.equal(editable.getAttribute(api.EDITABLE_ATTR), '1');
  assert.equal(dispatchedEvents.filter((e) => e.type === 'resize').length, 2);

  // Simulate New Chat: unmount old card and mount a brand-new composer card while already enabled.
  card.remove();
  const card2 = makeEl('div');
  card2.className = 'surface-composer-card';
  const editorWrap2 = makeEl('div');
  editorWrap2.className = 'relative w-full';
  const editable2 = makeEl('div');
  editable2.setAttribute('contenteditable', 'true');
  editable2.setAttribute('aria-label', 'Message input');
  editable2.offsetHeight = 26;
  editorWrap2.appendChild(editable2);
  const footer2 = makeEl('div');
  footer2.className = 'agy-composer-footer';
  const sendBtn2 = makeEl('button');
  sendBtn2.setAttribute('data-testid', 'send-button');
  footer2.appendChild(sendBtn2);
  card2.appendChild(editorWrap2);
  card2.appendChild(footer2);
  doc.body.appendChild(card2);

  assert.equal(ctl.sync(), true);
  assert.equal(editable2.getAttribute(api.EDITABLE_ATTR), '1');
  assert.equal(dispatchedEvents.filter((e) => e.type === 'resize').length, 3);

  assert.equal(ctl.sync(), true);
  assert.equal(dispatchedEvents.filter((e) => e.type === 'resize').length, 3);

  ctl.destroy();
});
