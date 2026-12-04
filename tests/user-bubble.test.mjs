import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import test from 'node:test';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

function loadUserBubbleModule() {
  const box = { globalThis: {} };
  box.globalThis = box;
  vm.runInNewContext(readFileSync(resolve(ROOT, 'src', 'renderer', 'user-bubble.js'), 'utf8'), box);
  return box.__agCompanionUserBubble;
}

const bubbleMod = loadUserBubbleModule();

function createMockDoc() {
  const attrs = new Map();
  const propMap = new Map();
  const html = {
    style: {
      setProperty(k, v) {
        propMap.set(k, String(v));
      },
      removeProperty(k) {
        propMap.delete(k);
      },
      getPropertyValue(k) {
        return propMap.get(k) || '';
      },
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
  };
  return { doc: { documentElement: html }, html, attrs, propMap };
}

test('user-bubble sanitizes hex colors, presets, strengths, and resolves dual-theme contrast foregrounds', () => {
  const {
    normalizeHexColor,
    normalizePreset,
    normalizeShape,
    clampStrength,
    resolveTint,
    resolveBubbleFg,
    PRESETS,
  } = bubbleMod;

  assert.equal(normalizeHexColor(' #edf3fd ', '#000000'), '#EDF3FD');
  assert.equal(normalizeHexColor('bad', '#2F75C3'), '#2F75C3');
  assert.equal(normalizePreset('plum', 'accent'), 'plum');
  assert.equal(normalizePreset('unknown', 'slate'), 'slate');
  assert.equal(normalizeShape('pill', 'default'), 'pill');
  assert.equal(normalizeShape('oval', 'default'), 'default');
  assert.equal(clampStrength(5, 20), 10);
  assert.equal(clampStrength(120, 20), 100);
  assert.equal(clampStrength(' 45 ', 20), 45);
  assert.equal(clampStrength('', 32), 32);
  assert.equal(clampStrength(true, 32), 32);
  assert.equal(clampStrength(null, 32), 32);

  assert.equal(resolveTint('accent', '#EDF3FD'), PRESETS.accent);
  assert.equal(resolveTint('custom', '#243044', '#FFFFFF'), '#243044');

  // Contrast foreground checks
  assert.equal(resolveBubbleFg('#EDF3FD', 100, false), '#111827');
  assert.equal(resolveBubbleFg('#243044', 100, true), '#ffffff');
  assert.equal(resolveBubbleFg('var(--primary)', 20, false), '');
  assert.equal(resolveBubbleFg('var(--primary)', 65, true), 'var(--primary-foreground, #ffffff)');
  assert.equal(resolveBubbleFg('#EDF3FD', 70, true), '#111827');
  assert.equal(resolveBubbleFg('#0F172A', 70, false), '#ffffff');
  assert.equal(resolveBubbleFg('#52647A', 32, true), '');
});

test('createUserBubbleController manages independent Light & Dark root variables and cleans up on disable/destroy', () => {
  const { doc, attrs, propMap } = createMockDoc();
  let stopped = false;
  let prefs = {
    enableUserBubble: true,
    userBubbleLightPreset: 'custom',
    userBubbleLightColor: '#EDF3FD',
    userBubbleLightStrength: 100,
    userBubbleDarkPreset: 'slate',
    userBubbleDarkColor: '#243044',
    userBubbleDarkStrength: 32,
  };

  const ctl = bubbleMod.createUserBubbleController({
    doc,
    isDestroyed: () => stopped,
    getPrefs: () => prefs,
  });

  assert.equal(ctl.sync(), true);
  assert.equal(attrs.get('data-ag-cmp-user-bubble'), '1');
  assert.equal(attrs.get('data-ag-cmp-bubble-light-fg'), '1');
  assert.equal(attrs.has('data-ag-cmp-bubble-dark-fg'), false);
  assert.equal(propMap.get('--ag-cmp-bubble-light-tint'), '#EDF3FD');
  assert.equal(propMap.get('--ag-cmp-bubble-light-bg'), 'color-mix(in srgb, #EDF3FD 100%, var(--card))');
  assert.equal(propMap.get('--ag-cmp-bubble-light-border'), 'color-mix(in srgb, #EDF3FD 100%, var(--border))');
  assert.equal(propMap.get('--ag-cmp-bubble-light-fg'), '#111827');
  assert.equal(propMap.get('--ag-cmp-bubble-dark-tint'), '#52647A');
  assert.equal(propMap.get('--ag-cmp-bubble-dark-bg'), 'color-mix(in srgb, #52647A 32%, var(--card))');
  assert.equal(propMap.get('--ag-cmp-bubble-dark-border'), 'color-mix(in srgb, #52647A 48%, var(--border))');
  assert.equal(propMap.has('--ag-cmp-bubble-dark-fg'), false);

  // Switching Dark to 100% custom #243044 updates Dark vars independently without altering Light vars
  prefs = {
    ...prefs,
    userBubbleDarkPreset: 'custom',
    userBubbleDarkColor: '#243044',
    userBubbleDarkStrength: 100,
  };
  assert.equal(ctl.sync(), true);
  assert.equal(attrs.get('data-ag-cmp-bubble-dark-fg'), '1');
  assert.equal(propMap.get('--ag-cmp-bubble-dark-fg'), '#ffffff');
  assert.equal(propMap.get('--ag-cmp-bubble-light-fg'), '#111827');

  // Toggle pill shape independently and clear when back to default / disabled
  assert.equal(attrs.has('data-ag-cmp-bubble-shape'), false);
  prefs = { ...prefs, userBubbleShape: 'pill' };
  assert.equal(ctl.sync(), true);
  assert.equal(attrs.get('data-ag-cmp-bubble-shape'), 'pill');
  assert.equal(ctl.getDebugState().shape, 'pill');

  prefs = { ...prefs, userBubbleShape: 'default' };
  assert.equal(ctl.sync(), true);
  assert.equal(attrs.has('data-ag-cmp-bubble-shape'), false);

  // Disabling clears all attributes and CSS properties
  prefs = { ...prefs, userBubbleShape: 'pill', enableUserBubble: false };
  assert.equal(ctl.sync(), false);
  assert.equal(attrs.size, 0);
  assert.equal(propMap.size, 0);

  // Re-enable then destroy cleans up cleanly
  prefs = { ...prefs, enableUserBubble: true };
  ctl.sync();
  assert.ok(propMap.size > 0);
  ctl.destroy();
  stopped = true;
  assert.equal(attrs.size, 0);
  assert.equal(propMap.size, 0);
});

test('styles.css scopes Light & Dark user bubble selectors with strict contrast isolation', () => {
  const css = readFileSync(resolve(ROOT, 'src', 'renderer', 'styles.css'), 'utf8');
  assert.ok(css.includes('[data-testid="user-input-step"] .agy-user-bubble-frame'));
  assert.ok(css.includes(':is([data-testid="user-message-bubble"], .agy-user-bubble)'));
  assert.ok(css.includes('html.dark:not(#_):not(#__)[data-ag-cmp-user-bubble="1"]'));
  assert.ok(css.includes('html[data-ag-cs-theme="dark"]:not(#_):not(#__)[data-ag-cmp-user-bubble="1"]'));
  // Ensure Light fg selector always excludes .dark and [data-ag-cs-theme="dark"]
  assert.ok(css.includes(':not(.dark):not([data-ag-cs-theme="dark"]):not(#_):not(#__)[data-ag-cmp-user-bubble="1"][data-ag-cmp-bubble-light-fg="1"]'));
  // Ensure Dark fg selector always excludes .light and [data-ag-cs-theme="light"]
  assert.ok(css.includes(':not(.light):not([data-ag-cs-theme="light"]):not(#_):not(#__)[data-ag-cmp-user-bubble="1"][data-ag-cmp-bubble-dark-fg="1"]'));
  // Ensure Pill shape overrides apply high-specificity radii for single & multi-line bubbles
  assert.ok(css.includes('html:not(#_):not(#__)[data-ag-cmp-user-bubble="1"][data-ag-cmp-bubble-shape="pill"] [data-testid="user-input-step"] .agy-user-bubble-frame'));
  assert.ok(css.includes('border-radius: 25px !important;'));
  assert.ok(css.includes('border-radius: 24px !important;'));
});
