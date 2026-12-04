(function (root) {
  'use strict';
  const G = root || (typeof globalThis !== 'undefined' ? globalThis : window);

  const ROOT_ATTR = 'data-ag-cmp-pill-composer';
  const CARD_ATTR = 'data-ag-cmp-pill-card';
  const EDITOR_ATTR = 'data-ag-cmp-pill-editor';
  const EDITOR_SLOT_ATTR = 'data-ag-cmp-pill-editor-slot';
  const EDITOR_INNER_ATTR = 'data-ag-cmp-pill-editor-inner';
  const EDITABLE_ATTR = 'data-ag-cmp-pill-editable';
  const ATTACH_TRAY_ATTR = 'data-ag-cmp-pill-attach-tray';
  const FOOTER_ATTR = 'data-ag-cmp-pill-footer';
  const PLUS_ATTR = 'data-ag-cmp-pill-plus';
  const ACTIONS_ATTR = 'data-ag-cmp-pill-actions';
  const MULTI_ATTR = 'data-ag-cmp-pill-multi';
  const ATTACH_ATTR = 'data-ag-cmp-pill-attach';

  const ALL_CHILD_ATTRS = [
    EDITOR_ATTR,
    EDITOR_SLOT_ATTR,
    EDITOR_INNER_ATTR,
    EDITABLE_ATTR,
    ATTACH_TRAY_ATTR,
    FOOTER_ATTR,
    PLUS_ATTR,
    ACTIONS_ATTR,
  ];

  function setAttrIfChanged(el, name, val) {
    if (!el || typeof el.setAttribute !== 'function') return;
    if (el.getAttribute?.(name) !== val) el.setAttribute(name, val);
  }

  function removeAttrIfPresent(el, name) {
    if (!el || typeof el.removeAttribute !== 'function') return;
    if (el.hasAttribute?.(name)) el.removeAttribute(name);
  }

  function setStylePropIfChanged(el, prop, val) {
    const st = el?.style;
    if (!st || typeof st.setProperty !== 'function') return;
    if (st.getPropertyValue?.(prop) !== val) st.setProperty(prop, val);
  }

  function removeStyleProp(el, prop) {
    el?.style?.removeProperty?.(prop);
  }

  function directChildOf(ancestor, node) {
    if (!ancestor || !node) return null;
    for (let cur = node; cur && cur !== ancestor; cur = cur.parentElement) {
      if (cur.parentElement === ancestor) return cur;
    }
    return null;
  }

  function readBoxSize(el) {
    if (!el) return { width: 0, height: 0 };
    let width = Number(el.offsetWidth) || 0;
    let height = Number(el.offsetHeight) || 0;
    if (!width || !height) {
      try {
        const rect = el.getBoundingClientRect?.();
        if (!width && Number.isFinite(rect?.width)) width = rect.width;
        if (!height && Number.isFinite(rect?.height)) height = rect.height;
      } catch {}
    }
    return { width, height };
  }

  function isVoiceContainer(el) {
    if (!el) return true;
    return Boolean(
      el.hasAttribute?.('data-ag-cmp-voice-hidden') ||
        el.hasAttribute?.('data-ag-cmp-voice-clean') ||
        el.closest?.('[data-ag-cmp-voice-hidden="1"], [data-testid="voice-teleprompter-slot"]') ||
        el.querySelector?.('[data-testid="voice-call-controls"], [data-testid="voice-call-end"]'),
    );
  }

  /**
   * Locate live Antigravity composer cards while skipping voice teleprompter wrappers.
   */
  function findComposerCards(doc) {
    if (!doc || typeof doc.querySelectorAll !== 'function') return [];
    const candidates =
      doc.querySelectorAll(
        '[data-testid="agent-input-box"] .surface-composer-card, #antigravity\\.agentSidePanelInputBox .surface-composer-card, .surface-composer-card',
      ) || [];
    const seen = new Set();
    const out = [];
    for (let i = 0; i < candidates.length; i++) {
      const card = candidates[i];
      if (!card || seen.has(card) || isVoiceContainer(card)) continue;
      seen.add(card);
      const editorEl = card.querySelector?.('[data-lexical-editor="true"], [aria-label="Message input"], [contenteditable="true"]');
      const footer = card.querySelector?.('.agy-composer-footer');
      if (editorEl && footer) out.push(card);
    }
    return out;
  }

  function findPlusButton(footer) {
    if (!footer) return null;
    const buttons = footer.querySelectorAll?.('button, [role="button"]') || [];
    for (let i = 0; i < buttons.length; i++) {
      const btn = buttons[i];
      if (!btn) continue;
      const tid = btn.getAttribute?.('data-testid') || '';
      if (
        tid === 'model-selector-trigger' ||
        tid === 'permissions-selector-trigger' ||
        tid === 'send-button' ||
        tid === 'input-send-button' ||
        tid === 'input-cancel-button' ||
        tid === 'voice-live-pill' ||
        tid === 'voice-start-button'
      ) {
        continue;
      }
      if (btn.closest?.('[data-testid="model-selector-trigger"], [data-testid="permissions-selector-trigger"]')) {
        continue;
      }
      if (btn.getAttribute?.('aria-haspopup') === 'menu') return btn;
    }
    for (let i = 0; i < buttons.length; i++) {
      const btn = buttons[i];
      if (!btn) continue;
      const txt = String(btn.textContent || '').trim();
      const label = `${btn.getAttribute?.('aria-label') || ''} ${btn.getAttribute?.('title') || ''}`.trim();
      if (txt === '+' || /add|attach|context|file|plus|添加|附件|上传/i.test(label)) return btn;
    }
    return null;
  }

  function findActionsGroup(footer) {
    if (!footer) return null;
    const actionEl = footer.querySelector?.(
      '[data-testid="send-button"], [data-testid="input-send-button"], [data-testid="input-cancel-button"], [data-testid="voice-live-pill"], [data-testid="voice-start-button"], [data-tooltip-id="input-send-button-record-tooltip"]',
    );
    if (!actionEl) return null;
    return directChildOf(footer, actionEl) || actionEl;
  }

  function isPlaceholderElement(el) {
    if (!el) return false;
    if (String(el.tagName || '').toUpperCase() !== 'P') return false;
    return String(el.className || '').split(/\s+/).includes('pointer-events-none');
  }

  function findInternalAttachTrays(editorWrap, editorEl, editorSlot) {
    const trays = [];
    const kids = editorWrap?.children || [];
    for (let i = 0; i < kids.length; i++) {
      const kid = kids[i];
      if (!kid || kid === editorEl || kid === editorSlot) continue;
      if (kid.contains?.(editorEl) || directChildOf(editorWrap, editorEl) === kid) continue;
      if (isPlaceholderElement(kid)) continue;
      if (String(kid.tagName || '').toUpperCase() === 'CANVAS') continue;
      if (kid.hasAttribute?.('data-ag-owned')) continue;
      if (kid.hidden || kid.style?.display === 'none') continue;
      const hasMediaOrCtrl = Boolean(kid.querySelector?.('img, video, svg, button, [role="button"]'));
      const sz = hasMediaOrCtrl ? null : readBoxSize(kid);
      if (hasMediaOrCtrl || (sz.height > 8 && ((kid.children?.length || 0) > 0 || String(kid.textContent || '').trim().length > 0))) {
        trays.push(kid);
      }
    }
    return trays;
  }

  function hasCardAttachments(card, editorWrap, footer, internalTrays) {
    if (internalTrays && internalTrays.length > 0) return true;
    const kids = card?.children || [];
    for (let i = 0; i < kids.length; i++) {
      const kid = kids[i];
      if (!kid || kid === editorWrap || kid === footer) continue;
      if (String(kid.tagName || '').toUpperCase() === 'CANVAS') continue;
      if (kid.hasAttribute?.('data-ag-owned')) continue;
      if (kid.hidden || kid.style?.display === 'none') continue;
      const sz = readBoxSize(kid);
      if (sz.height > 4 || (kid.children?.length || 0) > 0 || String(kid.textContent || '').trim().length > 0) {
        return true;
      }
    }
    return false;
  }

  /**
   * Tag a live composer card in-place without detaching any React/Lexical nodes.
   */
  function tagComposerCard(card) {
    if (!card) return null;
    const footer = card.querySelector?.('.agy-composer-footer') || null;
    const editorEl =
      card.querySelector?.('[data-lexical-editor="true"], [aria-label="Message input"], [contenteditable="true"]') || null;
    const editorWrap = directChildOf(card, editorEl);
    if (!footer || !editorWrap) return null;

    let editorSlot = directChildOf(editorWrap, editorEl);
    if (editorSlot === editorEl) editorSlot = null;

    const innerWrappers = new Set();
    for (let cur = editorEl?.parentElement; cur && cur !== editorWrap; cur = cur.parentElement) {
      innerWrappers.add(cur);
    }

    const plusBtn = findPlusButton(footer);
    const actionsGroup = findActionsGroup(footer);
    const internalTrays = findInternalAttachTrays(editorWrap, editorEl, editorSlot);
    const hasAttach = hasCardAttachments(card, editorWrap, footer, internalTrays);

    setAttrIfChanged(card, CARD_ATTR, '1');
    setAttrIfChanged(editorWrap, EDITOR_ATTR, '1');
    setAttrIfChanged(footer, FOOTER_ATTR, '1');
    if (plusBtn) setAttrIfChanged(plusBtn, PLUS_ATTR, '1');
    if (actionsGroup) setAttrIfChanged(actionsGroup, ACTIONS_ATTR, '1');

    const traySet = new Set(internalTrays);
    const wrapKids = editorWrap.children || [];
    for (let i = 0; i < wrapKids.length; i++) {
      const kid = wrapKids[i];
      if (!kid) continue;
      if (kid === editorSlot) setAttrIfChanged(kid, EDITOR_SLOT_ATTR, '1');
      else removeAttrIfPresent(kid, EDITOR_SLOT_ATTR);
      if (traySet.has(kid)) setAttrIfChanged(kid, ATTACH_TRAY_ATTR, '1');
      else removeAttrIfPresent(kid, ATTACH_TRAY_ATTR);
    }

    const existingInner = editorWrap.querySelectorAll?.(`[${EDITOR_INNER_ATTR}]`) || [];
    for (let i = 0; i < existingInner.length; i++) {
      if (!innerWrappers.has(existingInner[i])) removeAttrIfPresent(existingInner[i], EDITOR_INNER_ATTR);
    }
    for (const inner of innerWrappers) setAttrIfChanged(inner, EDITOR_INNER_ATTR, '1');

    const existingEditable = editorWrap.querySelectorAll?.(`[${EDITABLE_ATTR}]`) || [];
    for (let i = 0; i < existingEditable.length; i++) {
      if (existingEditable[i] !== editorEl) removeAttrIfPresent(existingEditable[i], EDITABLE_ATTR);
    }
    if (editorEl) setAttrIfChanged(editorEl, EDITABLE_ATTR, '1');

    const prev = card._agPillMeasured || { footerH: -1, rightPad: -1, isMulti: false, wrapLen: 0 };
    const fSize = readBoxSize(footer);
    const aSize = readBoxSize(actionsGroup);
    const eSize = readBoxSize(editorWrap);
    const elSize = readBoxSize(editorEl);

    const footerH = Math.max(24, Math.round((fSize.height > 0 ? fSize.height : 24) + 6));
    const rightPad = Math.max(76, Math.round((aSize.width > 0 ? aSize.width : 72) + 18));

    if (Math.abs(footerH - prev.footerH) > 1) {
      setStylePropIfChanged(card, '--ag-cmp-pill-footer-h', `${footerH}px`);
      prev.footerH = footerH;
    }
    if (Math.abs(rightPad - prev.rightPad) > 1) {
      setStylePropIfChanged(card, '--ag-cmp-pill-right-pad', `${rightPad}px`);
      prev.rightPad = rightPad;
    }

    const paraCount = editorEl?.querySelectorAll?.('p')?.length || 0;
    const editorText = String(editorEl?.textContent || '');
    const trimmedLen = editorText.trim().length;
    const explicitMulti = hasAttach || editorText.includes('\n') || paraCount > 1;
    const editorTall = elSize.height > 36;
    const wrapTallFallback = !prev.isMulti ? eSize.height > 58 : elSize.height === 0 && eSize.height > 96;

    let isMulti = false;
    if (explicitMulti) {
      isMulti = true;
      prev.wrapLen = 0;
    } else if (editorTall || wrapTallFallback) {
      isMulti = true;
      if (!prev.wrapLen && trimmedLen > 0) prev.wrapLen = trimmedLen;
    } else if (prev.isMulti && prev.wrapLen > 0) {
      if (trimmedLen > 0 && trimmedLen >= Math.max(1, prev.wrapLen - 4)) {
        isMulti = true;
      } else {
        isMulti = false;
        prev.wrapLen = 0;
      }
    } else {
      isMulti = false;
      prev.wrapLen = 0;
    }
    prev.isMulti = isMulti;
    card._agPillMeasured = prev;

    if (isMulti) setAttrIfChanged(card, MULTI_ATTR, '1');
    else removeAttrIfPresent(card, MULTI_ATTR);
    if (hasAttach) setAttrIfChanged(card, ATTACH_ATTR, '1');
    else removeAttrIfPresent(card, ATTACH_ATTR);

    return { card, editorWrap, editorEl, footer, plusBtn, actionsGroup, internalTrays, footerH, rightPad, isMulti, hasAttach };
  }

  function clearCardTags(card) {
    if (!card) return;
    removeAttrIfPresent(card, CARD_ATTR);
    removeAttrIfPresent(card, MULTI_ATTR);
    removeAttrIfPresent(card, ATTACH_ATTR);
    removeStyleProp(card, '--ag-cmp-pill-footer-h');
    removeStyleProp(card, '--ag-cmp-pill-right-pad');
    delete card._agPillMeasured;
    for (const attr of ALL_CHILD_ATTRS) {
      const nodes = card.querySelectorAll?.(`[${attr}]`) || [];
      for (let i = 0; i < nodes.length; i++) removeAttrIfPresent(nodes[i], attr);
    }
  }

  /**
   * Create the Minimalist Pill Composer controller bound to the host document.
   */
  function createPillComposerController(opts = {}) {
    const doc = opts.doc || (typeof document !== 'undefined' ? document : null);
    const win = opts.win || (typeof window !== 'undefined' ? window : G);
    const isDestroyed = typeof opts.isDestroyed === 'function' ? opts.isDestroyed : () => false;
    const getEnabled = typeof opts.getEnabled === 'function' ? opts.getEnabled : () => false;

    const activeCards = new Set();
    let observedTargets = new Set();
    let resizeObs = null;
    let nudgedEditors = new WeakSet();
    let cardParents = new WeakMap();
    let pendingNudgeRaf = 0;

    function cancelPendingNudge() {
      if (pendingNudgeRaf) {
        const caf = win?.cancelAnimationFrame || G.cancelAnimationFrame;
        if (typeof caf === 'function') caf(pendingNudgeRaf);
        pendingNudgeRaf = 0;
      }
    }

    function nudgeCoexistingLayout() {
      const fire = () => {
        pendingNudgeRaf = 0;
        if (isDestroyed() || !getEnabled()) return;
        try {
          if (typeof win?.dispatchEvent === 'function' && typeof win?.Event === 'function') {
            win.dispatchEvent(new win.Event('resize'));
          }
        } catch {}
      };
      const raf = win?.requestAnimationFrame || G.requestAnimationFrame;
      if (typeof raf === 'function') {
        if (!pendingNudgeRaf) pendingNudgeRaf = raf(fire);
      } else {
        fire();
      }
    }

    function disconnectResizeObserver() {
      if (resizeObs) {
        try {
          resizeObs.disconnect?.();
        } catch {}
        resizeObs = null;
      }
      observedTargets.clear();
    }

    function ensureResizeObserver(targets) {
      const RO = win?.ResizeObserver || G.ResizeObserver;
      if (typeof RO !== 'function') return;
      let needsReset = !resizeObs;
      if (!needsReset && observedTargets.size !== targets.size) needsReset = true;
      if (!needsReset) {
        for (const t of targets) {
          if (!observedTargets.has(t)) {
            needsReset = true;
            break;
          }
        }
      }
      if (!needsReset) return;
      disconnectResizeObserver();
      try {
        resizeObs = new RO(() => {
          if (isDestroyed() || !getEnabled()) {
            cleanup();
            return;
          }
          sync();
        });
        for (const t of targets) {
          if (t) {
            resizeObs.observe(t);
            observedTargets.add(t);
          }
        }
      } catch {
        resizeObs = null;
        observedTargets.clear();
      }
    }

    function cleanup() {
      cancelPendingNudge();
      nudgedEditors = new WeakSet();
      cardParents = new WeakMap();
      disconnectResizeObserver();
      doc?.documentElement?.removeAttribute?.(ROOT_ATTR);
      for (const card of activeCards) clearCardTags(card);
      activeCards.clear();
      const leftoverCards = doc?.querySelectorAll?.(`[${CARD_ATTR}]`) || [];
      for (let i = 0; i < leftoverCards.length; i++) clearCardTags(leftoverCards[i]);
      for (const attr of ALL_CHILD_ATTRS) {
        const nodes = doc?.querySelectorAll?.(`[${attr}]`) || [];
        for (let i = 0; i < nodes.length; i++) removeAttrIfPresent(nodes[i], attr);
      }
    }

    function sync() {
      if (isDestroyed() || !getEnabled()) {
        cleanup();
        return false;
      }
      if (!doc?.documentElement) return false;
      setAttrIfChanged(doc.documentElement, ROOT_ATTR, '1');

      const cards = findComposerCards(doc);
      const nextCards = new Set();
      const obsTargets = new Set();
      let needsNudge = false;

      for (let i = 0; i < cards.length; i++) {
        const info = tagComposerCard(cards[i]);
        if (!info) continue;
        if (!activeCards.has(info.card)) needsNudge = true;
        if (info.editorEl && !nudgedEditors.has(info.editorEl)) {
          nudgedEditors.add(info.editorEl);
          needsNudge = true;
        }
        const curParent = info.card.parentElement || null;
        if (cardParents.get(info.card) !== curParent) {
          cardParents.set(info.card, curParent);
          needsNudge = true;
        }
        nextCards.add(info.card);
        obsTargets.add(info.card);
        obsTargets.add(info.editorWrap);
        if (info.editorEl) obsTargets.add(info.editorEl);
        obsTargets.add(info.footer);
        if (info.actionsGroup) obsTargets.add(info.actionsGroup);
      }

      for (const prevCard of activeCards) {
        if (!nextCards.has(prevCard) || !prevCard.isConnected) {
          clearCardTags(prevCard);
          activeCards.delete(prevCard);
        }
      }
      for (const c of nextCards) activeCards.add(c);

      if (obsTargets.size > 0) ensureResizeObserver(obsTargets);
      else disconnectResizeObserver();

      if (needsNudge) nudgeCoexistingLayout();

      return true;
    }

    function destroy() {
      cleanup();
    }

    return {
      sync,
      destroy,
      getDebugState: () => ({
        enabled: Boolean(getEnabled()),
        active: doc?.documentElement?.getAttribute?.(ROOT_ATTR) === '1',
        cardCount: activeCards.size,
      }),
    };
  }

  const api = {
    ROOT_ATTR,
    CARD_ATTR,
    EDITOR_ATTR,
    EDITOR_SLOT_ATTR,
    EDITOR_INNER_ATTR,
    EDITABLE_ATTR,
    ATTACH_TRAY_ATTR,
    FOOTER_ATTR,
    PLUS_ATTR,
    ACTIONS_ATTR,
    MULTI_ATTR,
    ATTACH_ATTR,
    findComposerCards,
    tagComposerCard,
    clearCardTags,
    createPillComposerController,
  };

  if (typeof module === 'object' && module.exports) module.exports = api;
  G.__agCompanionPillComposer = api;
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this);
