(function (root) {
  'use strict';
  const G = root || (typeof globalThis !== 'undefined' ? globalThis : window);

  const ORB_ROOT_TESTID = 'ag-cmp-voice-orb';
  const AMBIENT_TESTID = 'ag-cmp-voice-ambient';
  const HIDDEN_ATTR = 'data-ag-cmp-voice-hidden';
  const CLEAN_ATTR = 'data-ag-cmp-voice-clean';
  const AMBIENT_ATTR = 'data-ag-cmp-voice-ambient';
  const POS_STORAGE_KEY = 'ag-cmp:voice-orb-pos:v1';
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const END_BTN_RE =
    /^(?:[×✕✖✗✘╳x]\s*)?(?:end(?:\s+(?:call|voice(?:\s+(?:chat|session))?|chat|session))?|hang\s*up|结束(?:通话|语音|对话)?|挂断|掛斷|終了)$/i;
  const TIMER_RE = /(?:^|[^\d:])(\d{1,2}:\d{2}(?::\d{2})?)(?!\d)/;
  const VOICE_STATUS_RE =
    /\b(?:antigravity|gemini|listening|connecting|speaking|thinking|interrupt|muted)\b|正在聆听|正在连接|连接中|随时提问|正在说话|回复中|思考中|正在思考|播报|打断|已静音|语音/i;
  const LISTENING_PROMPT_RE =
    /(?:正在聆听|随时提问|可以开始说话|正在连接|连接中|listening|ready to listen|ask anything|say something|speak now|connecting)/i;
  const FORBIDDEN_DESCENDANT_SELECTOR =
    '.agy-composer-footer, [data-testid="agent-input-box"], [data-testid="conversation-view"], [data-testid="model-selector-trigger"], [data-testid="permissions-selector-trigger"], [data-testid="send-button"], [data-testid="input-cancel-button"], [data-testid="settings-button"], [data-testid="new-conversation-button"], [data-testid="sidebar-navigation-items"], [aria-label="Message input"], [data-agy-original-aria-label="Message input"], .ag-cmp-profile-card, aside, nav';

  const NO_TR_ATTRS = [
    ['translate', 'no'],
    ['data-no-translate', 'true'],
    ['data-ag-localization-skip', 'true'],
    ['data-agy-no-translate', 'true'],
    ['data-antigravity-zh-skip', '1'],
    ['data-ag-no-i18n', ''],
    ['data-ag-owned', '1'],
  ];

  function getI18n() {
    return G.__agCompanionI18n || (typeof require === 'function' ? require('./i18n.js') : null);
  }

  function markNoTr(el) {
    if (el && typeof el.setAttribute === 'function') {
      for (let i = 0; i < NO_TR_ATTRS.length; i++) {
        el.setAttribute(NO_TR_ATTRS[i][0], NO_TR_ATTRS[i][1]);
      }
    }
    return el;
  }

  function setAttrIfChanged(el, name, val) {
    if (el && el.getAttribute?.(name) !== val) el.setAttribute?.(name, val);
  }

  function setTextIfChanged(el, text) {
    if (el && el.textContent !== text) el.textContent = text;
  }

  function createSvgEl(doc, tag, attrs = {}) {
    const el = typeof doc.createElementNS === 'function' ? doc.createElementNS(SVG_NS, tag) : doc.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v !== undefined && v !== null) el.setAttribute?.(k, String(v));
    }
    return el;
  }

  function buildSvg(doc, children, size = 14) {
    const svg = createSvgEl(doc, 'svg', {
      viewBox: '0 0 24 24',
      width: String(size),
      height: String(size),
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '1.9',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true',
    });
    for (const [tag, attrs] of children) {
      svg.appendChild(createSvgEl(doc, tag, attrs));
    }
    return svg;
  }

  function buildMicSvg(doc, muted) {
    const items = [
      ['path', { d: 'M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z' }],
      ['path', { d: 'M19 10v2a7 7 0 0 1-14 0v-2' }],
      ['line', { x1: '12', y1: '19', x2: '12', y2: '22' }],
    ];
    if (muted) items.push(['line', { x1: '3', y1: '3', x2: '21', y2: '21' }]);
    return buildSvg(doc, items, 14);
  }

  function buildSpeakerSvg(doc, muted = false) {
    const items = [['polygon', { points: '11 5 6 9 2 9 2 15 6 15 11 19 11 5' }]];
    if (muted) {
      items.push(['line', { x1: '23', y1: '9', x2: '17', y2: '15' }]);
      items.push(['line', { x1: '17', y1: '9', x2: '23', y2: '15' }]);
    } else {
      items.push(['path', { d: 'M15.54 8.46a5 5 0 0 1 0 7.07' }]);
      items.push(['path', { d: 'M19.07 4.93a10 10 0 0 1 0 14.14' }]);
    }
    return buildSvg(doc, items, 14);
  }

  function buildNativeBarSvg(doc) {
    return buildSvg(
      doc,
      [
        ['rect', { x: '3', y: '5', width: '18', height: '14', rx: '4' }],
        ['line', { x1: '7', y1: '12', x2: '13', y2: '12' }],
        ['circle', { cx: '16.5', cy: '12', r: '1.2', fill: 'currentColor' }],
      ],
      14,
    );
  }

  function buildCloseSvg(doc) {
    return buildSvg(
      doc,
      [
        ['line', { x1: '18', y1: '6', x2: '6', y2: '18' }],
        ['line', { x1: '6', y1: '6', x2: '18', y2: '18' }],
      ],
      11,
    );
  }

  function isElementHidden(el) {
    if (!el) return true;
    if (el.hidden) return true;
    if (el.style?.display === 'none' || el.style?.visibility === 'hidden') return true;
    return false;
  }

  function readRectHeight(el) {
    try {
      const h = el?.getBoundingClientRect?.()?.height;
      return Number.isFinite(h) ? h : 0;
    } catch {
      return 0;
    }
  }

  function readButtonText(el) {
    if (!el) return '';
    const chunks = [];
    function walk(node) {
      if (!node) return;
      const tag = String(node.tagName || '').toUpperCase();
      if (tag === 'SVG' || tag === 'TITLE' || tag === 'SCRIPT' || tag === 'STYLE') return;
      if (node.nodeType === 3) {
        const txt = String(node.nodeValue || '').trim();
        if (txt) chunks.push(txt);
        return;
      }
      const nodes = node.childNodes?.length ? node.childNodes : null;
      if (nodes) {
        for (let i = 0; i < nodes.length; i++) walk(nodes[i]);
        return;
      }
      const kids = node.children || [];
      if (kids.length === 0) {
        const txt = String(node.textContent || '').trim();
        if (txt) chunks.push(txt);
        return;
      }
      for (let i = 0; i < kids.length; i++) walk(kids[i]);
    }
    walk(el);
    const joined = chunks.join(' ').replace(/\s+/g, ' ').trim();
    if (joined) return joined;
    return String(el.textContent || '').replace(/\s+/g, ' ').trim();
  }

  function containsForbiddenBoundary(el, doc) {
    if (!el) return true;
    if (el === doc?.body || el === doc?.documentElement) return true;
    if (el.id === 'root' || el.id === 'antigravity.agentSidePanelInputBox') return true;
    const tid = el.getAttribute?.('data-testid') || '';
    if (
      tid === 'agent-input-box' ||
      tid === 'conversation-view' ||
      tid === 'sidebar-navigation-items' ||
      tid === 'subagent-tab-conversation'
    ) {
      return true;
    }
    const tag = String(el.tagName || '').toUpperCase();
    if (tag === 'ASIDE' || tag === 'NAV' || tag === 'MAIN' || tag === 'BODY' || tag === 'HTML') return true;
    if (el.querySelector?.(FORBIDDEN_DESCENDANT_SELECTOR)) {
      return true;
    }
    return false;
  }

  function isNodeInside(ancestor, node) {
    if (!ancestor || !node) return false;
    if (typeof ancestor.contains === 'function') return ancestor.contains(node);
    for (let cur = node; cur; cur = cur.parentElement) {
      if (cur === ancestor) return true;
    }
    return false;
  }

  function isControlMuted(btn, labelOf) {
    if (!btn) return false;
    const pressedAttr = btn.getAttribute?.('aria-pressed');
    if (pressedAttr === 'true') return true;
    if (btn.hasAttribute?.('data-pressed') && btn.getAttribute?.('data-pressed') !== 'false') return true;
    if (btn.getAttribute?.('data-muted') === 'true' || btn.getAttribute?.('data-state') === 'off') return true;
    const sig = `${pressedAttr || ''} ${btn.getAttribute?.('data-muted') || ''} ${btn.getAttribute?.('data-state') || ''} ${labelOf(btn)}`;
    if (/unmute|muted|mic\s*off|volume\s*off|取消静音|已静音|取消靜音|ミュート解除/i.test(sig)) return true;
    if (
      pressedAttr !== 'false' &&
      btn.querySelector?.(
        'line[x1="2"][y1="2"][x2="22"][y2="22"], line[x1="22"][y1="9"][x2="16"][y2="15"], line[x1="23"][y1="9"][x2="17"][y2="15"]',
      )
    ) {
      return true;
    }
    return false;
  }

  function extractNonButtonTexts(root, skipEl = null) {
    const out = [];
    function walk(node) {
      if (!node || node === skipEl) return;
      const tag = String(node.tagName || '').toUpperCase();
      if (tag === 'BUTTON' || tag === 'SVG' || tag === 'SCRIPT' || tag === 'STYLE') return;
      if (node !== root && node.getAttribute?.('role') === 'button') return;
      if (node.nodeType === 3) {
        const txt = String(node.nodeValue || '').trim();
        if (txt) out.push(txt);
        return;
      }
      const nodes = node.childNodes?.length ? node.childNodes : null;
      if (nodes) {
        for (let i = 0; i < nodes.length; i++) walk(nodes[i]);
        return;
      }
      const kids = node.children || [];
      if (kids.length === 0) {
        const txt = String(node.textContent || '').trim();
        if (txt) out.push(txt);
        return;
      }
      for (let i = 0; i < kids.length; i++) walk(kids[i]);
    }
    walk(root);
    if (out.length === 0 && !skipEl && typeof root?.textContent === 'string') {
      const fallback = root.textContent.trim();
      if (fallback) out.push(fallback);
    }
    return out;
  }

  function isOwnOverlayNode(el) {
    return Boolean(
      el?.closest?.(
        '[data-ag-owned="1"], .ag-cmp-voice-root, .ag-cmp-popover, .ag-cmp-acct-pop, .ag-cmp-page, #ag-cmp-settings-sec',
      ) ||
        el?.hasAttribute?.('data-ag-owned') ||
        String(el?.className || '').includes('ag-cmp-'),
    );
  }

  function parseVoiceCallCandidate(doc, endBtn, maxBarH, maxHostH) {
    let barEl = null;
    const directControls = endBtn.closest?.('[data-testid="voice-call-controls"]') || null;
    if (directControls && !containsForbiddenBoundary(directControls, doc)) {
      barEl = directControls;
    } else {
      const isDirectEnd = endBtn.getAttribute?.('data-testid') === 'voice-call-end';
      let cur = endBtn.parentElement;
      for (let depth = 0; cur && cur !== doc.body && depth < 16; depth++, cur = cur.parentElement) {
        if (containsForbiddenBoundary(cur, doc)) break;
        const innerBtns = cur.querySelectorAll?.('button, [role="button"]') || [];
        const nonBtnText = extractNonButtonTexts(cur).join(' ');
        const curText = String(cur.textContent || '');
        if (
          innerBtns.length >= 2 &&
          (isDirectEnd || TIMER_RE.test(nonBtnText) || TIMER_RE.test(curText) || VOICE_STATUS_RE.test(curText))
        ) {
          const rh = readRectHeight(cur);
          if (rh === 0 || rh <= maxBarH) {
            barEl = cur;
            break;
          }
        }
      }
    }
    if (!barEl) return null;

    // Anchor on official teleprompter slot first, then fall back to upward wrapper climb.
    let hostContainer = barEl;
    const directSlot = barEl.closest?.('[data-testid="voice-teleprompter-slot"], .agy-live-dock-slot') || null;
    if (directSlot && !containsForbiddenBoundary(directSlot, doc)) {
      hostContainer = directSlot;
    } else {
      let wrap = barEl.parentElement;
      for (let w = 0; wrap && wrap !== doc.body && w < 18; w++, wrap = wrap.parentElement) {
        if (containsForbiddenBoundary(wrap, doc)) break;
        const wh = readRectHeight(wrap);
        if (wh > 0 && wh > maxHostH) break;
        const kids = wrap.children || [];
        if (kids.length > 1) {
          let badSibling = false;
          for (let s = 0; s < kids.length; s++) {
            const sib = kids[s];
            if (!sib || sib === hostContainer) continue;
            if (containsForbiddenBoundary(sib, doc) || readRectHeight(sib) > maxHostH) {
              badSibling = true;
              break;
            }
          }
          if (badSibling) break;
        }
        hostContainer = wrap;
      }
    }

    const barBtns = [];
    const rawBtns = barEl.querySelectorAll?.('button, [role="button"]') || [];
    for (let b = 0; b < rawBtns.length; b++) {
      if (rawBtns[b]) barBtns.push(rawBtns[b]);
    }
    const otherBtns = barBtns.filter((b) => b !== endBtn);
    const labelOf = (b) =>
      `${b.getAttribute?.('aria-label') || ''} ${b.getAttribute?.('title') || ''} ${b.textContent || ''}`.trim();

    const micBtn =
      barEl.querySelector?.('[data-testid="voice-mute-button"]') ||
      otherBtns.find((b) => /mic|mute|麦克风|静音|麥克風|マイク/i.test(labelOf(b))) ||
      otherBtns.find((b) => !/\dx|\d+\.\dx|speed/i.test(labelOf(b))) ||
      null;
    const speakerBtn =
      barEl.querySelector?.('[data-testid="voice-call-agent-mute"]') ||
      otherBtns.find((b) => b !== micBtn && /speaker|audio|volume|sound|扬声器|声音|喇叭|スピーカー/i.test(labelOf(b))) ||
      otherBtns.find((b) => b !== micBtn && !/\dx|\d+\.\dx|speed/i.test(labelOf(b))) ||
      null;
    const expandBtn =
      barEl.querySelector?.('[data-testid="voice-call-collapse"]') ||
      otherBtns.find(
        (b) => b !== micBtn && b !== speakerBtn && /expand|transcript|caption|展开|字幕|展開|chevron/i.test(labelOf(b)),
      ) ||
      null;

    const textChunks = extractNonButtonTexts(barEl);
    let timerText = '';
    let speakerLabel = '';
    const extraBarTexts = [];
    for (const raw of textChunks) {
      const clean = raw.replace(/\s+/g, ' ').trim();
      if (!clean) continue;
      const tm = clean.match(TIMER_RE);
      if (tm) {
        const matchedTimer = tm[1];
        if (!timerText) timerText = matchedTimer;
        const remainder = clean
          .replace(matchedTimer, '')
          .replace(/^[·•|:\-\s]+|[·•|:\-\s]+$/g, '')
          .trim();
        if (remainder) {
          if (!speakerLabel && remainder.length <= 28 && !LISTENING_PROMPT_RE.test(remainder)) {
            speakerLabel = remainder;
          } else if (remainder !== speakerLabel) {
            extraBarTexts.push(remainder);
          }
        }
        continue;
      }
      if (!speakerLabel && clean.length <= 28 && !LISTENING_PROMPT_RE.test(clean)) {
        speakerLabel = clean;
      } else if (clean !== speakerLabel) {
        extraBarTexts.push(clean);
      }
    }
    if (!timerText) {
      const tmFallback = textChunks.join(' ').match(TIMER_RE) || String(barEl.textContent || '').match(TIMER_RE);
      timerText = tmFallback ? tmFallback[1] : '00:00';
    }

    const repliesEl = hostContainer.querySelector?.('[data-testid="live-docked-replies"]') || null;
    const hostBodyTexts = repliesEl
      ? extractNonButtonTexts(repliesEl, barEl)
      : hostContainer !== barEl
        ? extractNonButtonTexts(hostContainer, barEl)
        : [];
    const statusTexts = [...extraBarTexts, ...hostBodyTexts]
      .map((s) => String(s || '').replace(/\s+/g, ' ').trim())
      .filter(Boolean);
    const statusText = statusTexts.join(' ');
    const isListeningPromptOnly =
      statusTexts.length > 0 && statusTexts.every((t) => LISTENING_PROMPT_RE.test(t));

    return {
      barEl,
      hostContainer,
      endBtn,
      micBtn,
      speakerBtn,
      expandBtn,
      timerText,
      speakerLabel,
      statusText,
      isListeningPromptOnly,
      isMuted: isControlMuted(micBtn, labelOf),
      isSpeakerMuted: isControlMuted(speakerBtn, labelOf),
    };
  }

  /**
   * Locate the live Antigravity voice call bar via official data-testid anchors or End-button heuristics.
   */
  function findVoiceCallBar(doc) {
    if (!doc || typeof doc.querySelectorAll !== 'function') return null;
    const vh = Number(doc?.defaultView?.innerHeight || G.innerHeight) || 900;
    const maxBarH = Math.max(680, Math.round(vh * 0.9));
    const maxHostH = Math.max(760, Math.round(vh * 0.92));
    const seen = new Set();

    const directEndBtns = doc.querySelectorAll('[data-testid="voice-call-end"]') || [];
    for (let i = 0; i < directEndBtns.length; i++) {
      const endBtn = directEndBtns[i];
      if (!endBtn || isOwnOverlayNode(endBtn) || isElementHidden(endBtn)) continue;
      seen.add(endBtn);
      const parsed = parseVoiceCallCandidate(doc, endBtn, maxBarH, maxHostH);
      if (parsed) return parsed;
    }

    const buttons = doc.querySelectorAll('button, [role="button"]') || [];
    for (let i = 0; i < buttons.length; i++) {
      const endBtn = buttons[i];
      if (!endBtn || seen.has(endBtn) || isOwnOverlayNode(endBtn) || isElementHidden(endBtn)) continue;
      const candidates = [
        readButtonText(endBtn),
        String(endBtn.getAttribute?.('aria-label') || '').trim(),
        String(endBtn.getAttribute?.('title') || '').trim(),
      ];
      if (!candidates.some((txt) => txt && txt.length <= 64 && END_BTN_RE.test(txt))) continue;
      const parsed = parseVoiceCallCandidate(doc, endBtn, maxBarH, maxHostH);
      if (parsed) return parsed;
    }
    return null;
  }

  /**
   * Derive canonical voice animation state from speaker label, transcript status, turn status, and mute flag.
   */
  function deriveVoiceMode({
    speakerLabel = '',
    statusText = '',
    isListeningPromptOnly = null,
    isTurnRunning = false,
    isMuted = false,
  } = {}) {
    const lbl = String(speakerLabel || '').trim();
    const st = String(statusText || '').trim();
    const combined = `${lbl} ${st}`.trim();
    const listeningOnly =
      typeof isListeningPromptOnly === 'boolean'
        ? isListeningPromptOnly
        : Boolean(st) && LISTENING_PROMPT_RE.test(st);

    if (listeningOnly) {
      if (isTurnRunning || /(?:thinking|generating|processing|思考中|正在思考|生成中|处理中)/i.test(combined)) {
        return 'thinking';
      }
      if (isMuted) return 'muted';
      return 'listening';
    }

    if (/^(?:you|me|user|你|我)$/i.test(lbl)) {
      if (isTurnRunning) return 'thinking';
      if (isMuted) return 'muted';
      return 'listening';
    }

    if (/(?:speaking|正在说话|正在播报|回复中|正在發話|発話中)/i.test(combined)) {
      return 'speaking';
    }
    if (
      /\b(?:gemini|antigravity|assistant|ai|model)\b/i.test(lbl) ||
      (lbl &&
        !/^(?:you|me|user|你|我|listening|connecting|聆听中|聆聽中|待機中|idle|正在连接|连接中)$/i.test(lbl) &&
        !/^\d{1,2}:\d{2}/.test(lbl))
    ) {
      return 'speaking';
    }
    if (isTurnRunning || /(?:thinking|generating|processing|思考|生成)/i.test(combined)) {
      return 'thinking';
    }
    if (isMuted) return 'muted';
    return 'listening';
  }

  /**
   * Deterministic unit Fibonacci sphere particles with tangent basis & seeded organic flow harmonics.
   */
  function createOrbParticles(count = 92) {
    const n = Math.max(24, Math.min(240, Math.trunc(Number(count) || 92)));
    const goldenAngle = Math.PI * (3 - Math.sqrt(5));
    const points = [];
    for (let i = 0; i < n; i++) {
      const y = 1 - (i / Math.max(1, n - 1)) * 2;
      const r = Math.sqrt(Math.max(0, 1 - y * y));
      const theta = goldenAngle * i;
      const sx = Math.cos(theta) * r;
      const sy = y;
      const sz = Math.sin(theta) * r;

      // Orthonormal tangent basis (u, v) at (sx, sy, sz) for divergence-free spherical curl flow.
      const hx = Math.abs(sy) > 0.9 ? 1 : 0;
      const hy = Math.abs(sy) > 0.9 ? 0 : 1;
      const ux0 = hy * sz;
      const uy0 = -hx * sz;
      const uz0 = hx * sy - hy * sx;
      const uLen = Math.hypot(ux0, uy0, uz0) || 1;
      const ux = ux0 / uLen;
      const uy = uy0 / uLen;
      const uz = uz0 / uLen;
      const vx = sy * uz - sz * uy;
      const vy = sz * ux - sx * uz;
      const vz = sx * uy - sy * ux;

      // ~28% crisp constellation anchor nodes, ~72% ultra-fine wispy depth particles for airy negative space.
      const anchor = (i * 37) % 11 < 3;
      const weight = anchor ? 1.05 + 0.25 * ((i % 3) / 2) : 0.42 + 0.24 * ((i % 5) / 4);
      const tone = ((i * 29) % n) / n;

      points.push({
        sx,
        sy,
        sz,
        ux,
        uy,
        uz,
        vx,
        vy,
        vz,
        tx: sx * 0.96,
        ty: sy * 0.96,
        tz: sz * 0.96,
        anchor,
        weight,
        tone,
        freqA: 0.43 + 0.37 * (((i * 19) % 13) / 12),
        freqB: 0.37 + 0.33 * (((i * 23) % 11) / 10),
        phi: (i * 2.39996) % (Math.PI * 2),
      });
    }
    return points;
  }

  function lerpChannel(a, b, t) {
    return Math.round(a + (b - a) * t);
  }

  function formatRgba(c0, c1, t, alpha) {
    const clampedT = Math.max(0, Math.min(1, t));
    const r = lerpChannel(c0[0], c1[0], clampedT);
    const g = lerpChannel(c0[1], c1[1], clampedT);
    const b = lerpChannel(c0[2], c1[2], clampedT);
    return `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(3)})`;
  }

  function mixColor(c0, c1, t) {
    const clampedT = Math.max(0, Math.min(1, t));
    return [lerpChannel(c0[0], c1[0], clampedT), lerpChannel(c0[1], c1[1], clampedT), lerpChannel(c0[2], c1[2], clampedT)];
  }

  function buildOrbPalette(dark, muteMix) {
    // Ink Blue + Prussian Blue palette calibrated for Light and Dark backgrounds.
    const baseInk = dark ? [72, 134, 206] : [11, 39, 78];
    const basePrussian = dark ? [142, 196, 250] : [18, 82, 142];
    const mutedSlate = dark ? [154, 170, 194] : [94, 110, 132];
    const m = Math.max(0, Math.min(1, muteMix)) * 0.54;
    return {
      ink: mixColor(baseInk, mutedSlate, m),
      prussian: mixColor(basePrussian, mutedSlate, m),
    };
  }

  function createHaloSpores(count = 28) {
    const n = Math.max(12, Math.trunc(Number(count) || 28));
    const goldenAngle = Math.PI * (3 - Math.sqrt(5));
    const spores = [];
    for (let i = 0; i < n; i++) {
      const dz = 0.72 * (1 - ((i + 0.5) / n) * 2);
      const xyR = Math.sqrt(Math.max(0, 1 - dz * dz));
      const theta = goldenAngle * i + 0.51;
      spores.push({
        dx: Math.cos(theta) * xyR,
        dy: Math.sin(theta) * xyR,
        dz,
        phase: (i * 0.6180339887) % 1,
        speed: 0.14 + 0.12 * (((i * 17) % 11) / 10),
        drift: ((i % 2 === 0 ? 1 : -1) * (0.045 + 0.065 * (((i * 13) % 7) / 6))),
        size: 0.32 + 0.28 * (((i * 23) % 13) / 12),
        tone: ((i * 31) % n) / n,
      });
    }
    return spores;
  }

  function isDarkTheme(doc, win) {
    const html = doc?.documentElement;
    if (html?.classList?.contains?.('dark') || html?.getAttribute?.('data-ag-cs-theme') === 'dark') {
      return true;
    }
    if (html?.classList?.contains?.('light') || html?.getAttribute?.('data-ag-cs-theme') === 'light') {
      return false;
    }
    try {
      return Boolean(win?.matchMedia?.('(prefers-color-scheme: dark)')?.matches);
    } catch {
      return false;
    }
  }

  function findConversationView(doc) {
    if (!doc || typeof doc.querySelectorAll !== 'function') return null;
    const views = doc.querySelectorAll('[data-testid="conversation-view"]') || [];
    for (let i = 0; i < views.length; i++) {
      const cv = views[i];
      if (!cv || cv.closest?.('.agy-home') || cv.closest?.('[data-testid="subagent-tab-conversation"]')) continue;
      return cv;
    }
    return null;
  }

  function findComposerAnchor(doc) {
    if (!doc) return null;
    return (
      doc.querySelector?.('[data-testid="agent-input-box"]') ||
      doc.getElementById?.('antigravity.agentSidePanelInputBox') ||
      null
    );
  }

  function createVoiceOrbController(opts = {}) {
    const doc = opts.doc || (typeof document !== 'undefined' ? document : null);
    const win = opts.win || (typeof window !== 'undefined' ? window : G);
    const isDestroyed = typeof opts.isDestroyed === 'function' ? opts.isDestroyed : () => false;
    const getEnabled = typeof opts.getEnabled === 'function' ? opts.getEnabled : () => true;
    const getVisualMode = typeof opts.getVisualMode === 'function' ? opts.getVisualMode : () => 'orb';
    const getLang = typeof opts.getLang === 'function' ? opts.getLang : () => 'zh-CN';
    const hasRunningTurn = typeof opts.hasRunningTurn === 'function' ? opts.hasRunningTurn : () => false;

    const particles = createOrbParticles(92);
    const projBuf = particles.map(() => ({ x: 0, y: 0, z: 0, r: 1, alpha: 0.5, tone: 0, depth: 0.5, prom: 0 }));
    const haloSpores = createHaloSpores(28);
    const sporeBuf = haloSpores.map(() => ({ x: 0, y: 0, dz: 0, r: 0.4, alpha: 0, tone: 0 }));

    let rootEl = null;
    let orbBtnEl = null;
    let canvasEl = null;
    let ctx2d = null;
    let dotEls = [];
    let ambientEl = null;
    let ambientWashEl = null;
    let ambientCoreEl = null;
    let pillEl = null;
    let statusDotEl = null;
    let statusLblEl = null;
    let timerEl = null;
    let micBtnEl = null;
    let speakerBtnEl = null;
    let nativeBtnEl = null;
    let endBtnEl = null;

    let rafId = 0;
    let lastFrameTs = 0;
    let animTime = 0;
    let sphereYaw = 0;
    let dotWavePhase = 0;
    let ambientBreathPhase = 0;
    let ambientSpeakPhase = 0;
    let flowTime = 0;
    let ripplePhase = 0;
    let twinklePhase = 0;
    let speakMix = 0;
    let thinkMix = 0;
    let muteMix = 0;
    let speechImpulse = 0;
    let speechEnv = 0;
    let lastStatusSig = '';
    let posSyncAccum = 0;
    let lastAmbientPos = null;

    let activeCall = null;
    let trackedHostEl = null;
    let hostObserver = null;
    let hostMutTimer = 0;
    let unmountGraceTimer = 0;
    let currentMode = 'listening';
    let showNativeBar = false;
    let pillPinned = false;
    let orbHovered = false;
    let hoverDismissed = false;
    let hidePillTimer = 0;
    let suppressNextClick = false;
    let suppressClickTimer = 0;
    let renderedMicMuted = null;
    let renderedSpeakerMuted = null;
    let previewMode = '';
    let customPos = readSavedPos();
    let dragState = null;

    function getText() {
      const i18n = getI18n();
      return i18n ? i18n.getLocale(getLang()) : {};
    }

    function readSavedPos() {
      try {
        const raw = win?.localStorage?.getItem?.(POS_STORAGE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (Number.isFinite(parsed?.left) && Number.isFinite(parsed?.top)) {
          return { left: parsed.left, top: parsed.top };
        }
      } catch {}
      return null;
    }

    function writeSavedPos(pos) {
      if (!pos) return;
      try {
        win?.localStorage?.setItem?.(POS_STORAGE_KEY, JSON.stringify({ left: Math.round(pos.left), top: Math.round(pos.top) }));
      } catch {}
    }

    function clampPos(left, top) {
      const vw = Number(win?.innerWidth) || 1280;
      const vh = Number(win?.innerHeight) || 800;
      return {
        left: Math.max(12, Math.min(vw - 108, left)),
        top: Math.max(12, Math.min(vh - 108, top)),
      };
    }

    function resolveVisualMode() {
      return getVisualMode() === 'ambient' ? 'ambient' : 'orb';
    }

    function applyRootPosition() {
      if (!rootEl || !rootEl.style) return;
      const vw = Number(win?.innerWidth) || 1280;
      const vh = Number(win?.innerHeight) || 800;
      if (resolveVisualMode() === 'ambient') {
        const comp = findComposerAnchor(doc);
        let rect = null;
        try {
          rect = comp?.getBoundingClientRect?.() || null;
        } catch {
          rect = null;
        }
        const rawLeft =
          rect && Number.isFinite(rect.left) && Number.isFinite(rect.width) && rect.width > 0
            ? rect.left + rect.width / 2
            : vw / 2;
        const rawTop =
          rect && Number.isFinite(rect.top) && rect.top > 0
            ? rect.top - 36
            : vh - 154;
        const left = Math.round(Math.max(80, Math.min(vw - 80, rawLeft)));
        const top = Math.round(Math.max(12, Math.min(vh - 40, rawTop)));
        if (lastAmbientPos && Math.abs(lastAmbientPos.left - left) <= 2 && Math.abs(lastAmbientPos.top - top) <= 2) {
          if (pillEl) setAttrIfChanged(pillEl, 'data-side', 'top');
          return;
        }
        lastAmbientPos = { left, top };
        const nextLeft = `${left}px`;
        const nextTop = `${top}px`;
        if (rootEl.style.left !== nextLeft) rootEl.style.left = nextLeft;
        if (rootEl.style.top !== nextTop) rootEl.style.top = nextTop;
        if (pillEl) setAttrIfChanged(pillEl, 'data-side', 'top');
        return;
      }
      lastAmbientPos = null;
      const pos = customPos ? clampPos(customPos.left, customPos.top) : clampPos(vw - 124, vh - 210);
      const nextLeft = `${Math.round(pos.left)}px`;
      const nextTop = `${Math.round(pos.top)}px`;
      if (rootEl.style.left !== nextLeft) rootEl.style.left = nextLeft;
      if (rootEl.style.top !== nextTop) rootEl.style.top = nextTop;
      if (pillEl) {
        const openLeft = pos.left > 290;
        setAttrIfChanged(pillEl, 'data-side', openLeft ? 'left' : 'right');
      }
    }

    function removeAmbientAura() {
      doc?.documentElement?.removeAttribute?.(AMBIENT_ATTR);
      const stale = doc?.querySelectorAll?.(`[data-testid="${AMBIENT_TESTID}"]`) || [];
      for (let i = 0; i < stale.length; i++) stale[i]?.remove?.();
      ambientEl?.remove?.();
      ambientEl = null;
      ambientWashEl = null;
      ambientCoreEl = null;
    }

    function ensureAmbientAura() {
      if (resolveVisualMode() !== 'ambient' || isDestroyed() || !getEnabled()) {
        removeAmbientAura();
        return null;
      }
      doc?.documentElement?.setAttribute?.(AMBIENT_ATTR, '1');
      if (!doc || typeof doc.createElement !== 'function') return null;

      const conv = findConversationView(doc);
      const targetParent = conv || doc.body;
      if (!targetParent) return null;
      const scope = conv ? 'conv' : 'viewport';

      if (!ambientEl) {
        const stale = doc.querySelectorAll?.(`[data-testid="${AMBIENT_TESTID}"]`) || [];
        for (let i = 0; i < stale.length; i++) stale[i]?.remove?.();

        const wrap = doc.createElement('div');
        wrap.className = 'ag-cmp-voice-ambient';
        wrap.setAttribute('data-testid', AMBIENT_TESTID);
        wrap.setAttribute('aria-hidden', 'true');
        markNoTr(wrap);

        const wash = doc.createElement('div');
        wash.className = 'ag-cmp-voice-ambient-wash';
        const core = doc.createElement('div');
        core.className = 'ag-cmp-voice-ambient-core';
        wrap.appendChild(wash);
        wrap.appendChild(core);

        ambientEl = wrap;
        ambientWashEl = wash;
        ambientCoreEl = core;
      }

      if (ambientEl.parentElement !== targetParent) {
        if (scope === 'conv' && typeof targetParent.insertBefore === 'function') {
          targetParent.insertBefore(ambientEl, targetParent.firstChild || null);
        } else {
          targetParent.appendChild?.(ambientEl);
        }
      }
      setAttrIfChanged(ambientEl, 'data-scope', scope);
      setAttrIfChanged(ambientEl, 'data-mode', currentMode);
      return ambientEl;
    }

    function clearHostMutTimer() {
      if (hostMutTimer) {
        clearTimeout(hostMutTimer);
        hostMutTimer = 0;
      }
    }

    function clearUnmountGraceTimer() {
      if (unmountGraceTimer) {
        clearTimeout(unmountGraceTimer);
        unmountGraceTimer = 0;
      }
    }

    function disconnectHostObserver() {
      clearHostMutTimer();
      if (hostObserver) {
        try {
          hostObserver.disconnect?.();
        } catch {}
        hostObserver = null;
      }
    }

    function attachHostObserver(targetEl) {
      if (!targetEl) return;
      const MO = win?.MutationObserver || G.MutationObserver;
      if (typeof MO !== 'function') return;
      disconnectHostObserver();
      try {
        hostObserver = new MO((mutations) => {
          if (isDestroyed()) return;
          let structural = false;
          let relevant = false;
          if (!Array.isArray(mutations) || mutations.length === 0) {
            structural = true;
            relevant = true;
          } else {
            for (let i = 0; i < mutations.length; i++) {
              const m = mutations[i];
              if (
                m?.type === 'attributes' &&
                m.target === trackedHostEl &&
                (m.attributeName === HIDDEN_ATTR || m.attributeName === CLEAN_ATTR)
              ) {
                continue;
              }
              relevant = true;
              if (m?.type === 'childList' || m?.type === 'attributes') {
                structural = true;
              }
            }
          }
          if (!relevant) return;
          if (structural) {
            clearHostMutTimer();
            sync();
            return;
          }
          if (!hostMutTimer) {
            hostMutTimer = setTimeout(() => {
              hostMutTimer = 0;
              if (!isDestroyed()) sync();
            }, 32);
          }
        });
        hostObserver.observe(targetEl, {
          childList: true,
          subtree: true,
          characterData: true,
          attributes: true,
        });
      } catch {
        hostObserver = null;
      }
    }

    function restoreTrackedHost() {
      disconnectHostObserver();
      if (!trackedHostEl) return;
      trackedHostEl.removeAttribute?.(HIDDEN_ATTR);
      trackedHostEl.removeAttribute?.(CLEAN_ATTR);
      trackedHostEl = null;
    }

    function clearHidePillTimer() {
      if (hidePillTimer) {
        clearTimeout(hidePillTimer);
        hidePillTimer = 0;
      }
    }

    function clearSuppressClickTimer() {
      if (suppressClickTimer) {
        clearTimeout(suppressClickTimer);
        suppressClickTimer = 0;
      }
    }

    function isPillOpen() {
      return Boolean((pillPinned || (orbHovered && !hoverDismissed)) && !dragState?.moved);
    }

    function updatePillVisibility() {
      if (!pillEl) return;
      setAttrIfChanged(pillEl, 'data-open', isPillOpen() ? '1' : '0');
    }

    function stopRaf() {
      if (rafId && typeof win?.cancelAnimationFrame === 'function') {
        win.cancelAnimationFrame(rafId);
      }
      rafId = 0;
      lastFrameTs = 0;
    }

    function drawHaloSporesPass(isFront, palette) {
      for (let i = 0; i < sporeBuf.length; i++) {
        const s = sporeBuf[i];
        if ((s.dz >= 0) !== isFront || s.alpha <= 0.008) continue;
        ctx2d.fillStyle = formatRgba(palette.ink, palette.prussian, 0.35 + 0.55 * s.tone, s.alpha);
        ctx2d.beginPath();
        ctx2d.arc(s.x, s.y, s.r, 0, Math.PI * 2);
        ctx2d.fill();
      }
    }

    function drawAmbientFrame(dtSec, reduced) {
      const targetEnv = speakMix * (0.45 + 0.55 * speechImpulse);
      speechImpulse = Math.max(0, speechImpulse - dtSec * 0.72);
      speechEnv += (targetEnv - speechEnv) * Math.min(1, dtSec * (targetEnv > speechEnv ? 2.4 : 0.95));

      posSyncAccum += dtSec;
      if (posSyncAccum >= 0.16) {
        posSyncAccum = 0;
        applyRootPosition();
      }

      ambientBreathPhase = (ambientBreathPhase + dtSec * (reduced ? 0 : 1.15)) % (Math.PI * 2);
      ambientSpeakPhase = (ambientSpeakPhase + dtSec * (reduced ? 0 : 1.85)) % (Math.PI * 2);
      const bCalm = reduced ? 0.5 : 0.5 + 0.5 * Math.sin(ambientBreathPhase);
      const bSpeak = reduced ? 0.5 : 0.5 + 0.5 * Math.sin(ambientSpeakPhase);
      const swell = speechEnv * (0.68 + 0.32 * bSpeak);
      const alive = Math.max(0, Math.min(1, 1 - muteMix));

      if (ambientWashEl?.style) {
        const washOp = Math.min(0.96, Math.max(0.22, alive * (0.62 + 0.16 * bCalm * (1 - speakMix) + 0.28 * swell + 0.08 * thinkMix) + muteMix * 0.22));
        const washSX = 1 + (0.025 * bCalm + 0.04 * swell) * alive;
        const washSY = 1 + (0.045 * bCalm + 0.1 * swell + 0.04 * thinkMix) * alive;
        const washDY = -((2 * bCalm + 6 * swell) * alive);
        ambientWashEl.style.opacity = washOp.toFixed(3);
        ambientWashEl.style.transform = `translate3d(0, ${washDY.toFixed(2)}px, 0) scale(${washSX.toFixed(3)}, ${washSY.toFixed(3)})`;
      }

      if (ambientCoreEl?.style) {
        const coreOp = Math.min(0.96, Math.max(0.16, alive * (0.48 + 0.18 * bCalm * (1 - speakMix) + 0.36 * swell + 0.1 * thinkMix) + muteMix * 0.16));
        const coreSX = 1 + (0.03 * bCalm + 0.055 * swell) * alive;
        const coreSY = 1 + (0.06 * bCalm + 0.15 * swell + 0.05 * thinkMix) * alive;
        const coreDY = -((2.5 * bCalm + 9 * swell) * alive);
        ambientCoreEl.style.opacity = coreOp.toFixed(3);
        ambientCoreEl.style.transform = `translate3d(0, ${coreDY.toFixed(2)}px, 0) scale(${coreSX.toFixed(3)}, ${coreSY.toFixed(3)})`;
      }

      if (dotEls.length > 0) {
        const dotFreq = 1.9 + 1.15 * speakMix + 0.4 * thinkMix;
        dotWavePhase = (dotWavePhase + dtSec * (reduced ? 0 : dotFreq)) % (Math.PI * 2);
        const amp = 1.25 + 0.95 * speakMix * (0.7 + 0.3 * speechEnv) + 0.25 * thinkMix;
        const quiet = muteMix > 0.6 || reduced;
        for (let i = 0; i < dotEls.length; i++) {
          const d = dotEls[i];
          if (!d?.style) continue;
          if (quiet) {
            d.style.transform = 'translate3d(0, 0px, 0) scale(0.93)';
            d.style.opacity = muteMix > 0.6 ? '0.48' : '0.84';
          } else {
            const w = Math.sin(dotWavePhase - i * 0.88);
            const dy = (w * amp).toFixed(2);
            const sc = (0.93 + 0.14 * (0.5 + 0.5 * w)).toFixed(3);
            const op = (0.76 + 0.22 * (0.5 + 0.5 * w)).toFixed(3);
            d.style.transform = `translate3d(0, ${dy}px, 0) scale(${sc})`;
            d.style.opacity = op;
          }
        }
      }
    }

    function drawFrame(dtSec) {
      const reduced = Boolean(win?.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
      const tSpeaking = currentMode === 'speaking' ? 1 : 0;
      const tThink = currentMode === 'thinking' ? 1 : 0;
      const tMuted = currentMode === 'muted' ? 1 : 0;
      const blendRate = Math.min(1, dtSec * 6.5);
      speakMix += (tSpeaking - speakMix) * blendRate;
      thinkMix += (tThink - thinkMix) * blendRate;
      muteMix += (tMuted - muteMix) * blendRate;

      animTime += dtSec * (reduced ? 0.12 : 1);
      const t = animTime;

      if (resolveVisualMode() === 'ambient') {
        drawAmbientFrame(dtSec, reduced);
        return;
      }

      if (!canvasEl || !ctx2d) return;
      const cssSize = 96;
      const dpr = Math.max(1, Math.min(2, Number(win?.devicePixelRatio) || 1));
      const targetPx = Math.round(cssSize * dpr);
      if (canvasEl.width !== targetPx || canvasEl.height !== targetPx) {
        canvasEl.width = targetPx;
        canvasEl.height = targetPx;
      }
      // Non-uniform fluid angular momentum surge so rotation feels buoyant rather than mechanical.
      const surge = reduced ? 1 : 1 + 0.36 * Math.sin(t * 0.37) + 0.22 * Math.cos(t * 0.61 + 1.1);
      sphereYaw =
        (sphereYaw +
          dtSec * (reduced ? 0.08 : 1) * surge * (0.42 + 0.48 * speakMix + 0.72 * thinkMix - 0.18 * muteMix)) %
        (Math.PI * 2);

      // Multi-harmonic buoyant wander (weightless float even when calm, livelier cadence drift while speaking).
      const floatAmp = 1.05 + 3.6 * speakMix + 0.45 * thinkMix;
      const driftX = reduced
        ? 0
        : (0.62 * Math.sin(t * 0.79) + 0.28 * Math.cos(t * 1.43 + 0.8) + 0.14 * Math.sin(t * 2.27)) * floatAmp;
      const driftY = reduced
        ? 0
        : (0.58 * Math.cos(t * 0.67 + 0.4) + 0.3 * Math.sin(t * 1.31) + 0.14 * Math.cos(t * 2.09 + 1.5)) * floatAmp;
      const breath = reduced
        ? 1
        : 1 +
          (0.068 * Math.sin(t * 2.8) + 0.032 * Math.cos(t * 4.7 + 0.6)) * speakMix +
          (0.026 * Math.sin(t * 1.25) + 0.012 * Math.cos(t * 1.93)) * (1 - speakMix);

      // Three-axis non-repeating gyroscopic precession: Yaw(Y) -> Pitch(X) -> Roll(Z).
      const spherePitch = reduced ? 0.15 : 0.56 * Math.sin(t * 0.29 + 0.4) + 0.28 * Math.cos(t * 0.53 + 1.7);
      const sphereRoll = reduced ? 0 : 0.42 * Math.sin(t * 0.23 + 2.1) + 0.2 * Math.cos(t * 0.43 + 0.5);
      const cosSY = Math.cos(sphereYaw);
      const sinSY = Math.sin(sphereYaw);
      const cosSX = Math.cos(spherePitch);
      const sinSX = Math.sin(spherePitch);
      const cosSZ = Math.cos(sphereRoll);
      const sinSZ = Math.sin(sphereRoll);

      // Slowly wandering 3D prominence wave axis highlights crisp constellation clusters organically.
      const fx0 = Math.sin(t * 0.47 + 0.3);
      const fy0 = Math.cos(t * 0.39 + 1.1);
      const fz0 = Math.sin(t * 0.31 + 2.4);
      const fLen = Math.hypot(fx0, fy0, fz0) || 1;
      const fdx = fx0 / fLen;
      const fdy = fy0 / fLen;
      const fdz = fz0 / fLen;

      const cx = cssSize / 2 + driftX;
      const cy = cssSize / 2 + driftY;
      const baseR = 23.2 * breath;
      const curlAmp = reduced ? 0 : 0.14 + 0.11 * speakMix + 0.09 * thinkMix;
      const radialAmp = reduced ? 0 : 0.02 + 0.048 * speakMix + 0.018 * thinkMix;
      const flowSpeed = 1 + 0.45 * speakMix + 0.35 * thinkMix;
      flowTime += dtSec * (reduced ? 0.12 : flowSpeed);
      ripplePhase = (ripplePhase + dtSec * (reduced ? 0 : 1.8 + 1.7 * speakMix)) % (Math.PI * 2);
      twinklePhase = (twinklePhase + dtSec * (reduced ? 0 : 1.6 + 1.4 * speakMix)) % (Math.PI * 2);

      for (let i = 0; i < particles.length; i++) {
        const pt = particles[i];
        // Divergence-free tangential surface curl flow + normalized projection keeps silhouette cleanly spherical.
        const du = curlAmp * Math.sin(flowTime * pt.freqA + pt.sy * 2.9 + pt.phi);
        const dv = curlAmp * Math.cos(flowTime * pt.freqB - pt.sx * 2.7 + pt.tone * 6.283);
        const cx0 = pt.sx + pt.ux * du + pt.vx * dv;
        const cy0 = pt.sy + pt.uy * du + pt.vy * dv;
        const cz0 = pt.sz + pt.uz * du + pt.vz * dv;
        const cInv = 1 / (Math.hypot(cx0, cy0, cz0) || 1);
        const wave = reduced ? 1 : 1 + radialAmp * Math.sin(ripplePhase + cx0 * 2.3 - cy0 * 1.9 + pt.phi * 0.4);
        const sx = cx0 * cInv * wave;
        const sy = cy0 * cInv * wave;
        const sz = cz0 * cInv * wave;

        // 3D rotation Y -> X -> Z
        const rx1 = sx * cosSY + sz * sinSY;
        const rz1 = -sx * sinSY + sz * cosSY;
        const ry1 = sy * cosSX - rz1 * sinSX;
        const rz = sy * sinSX + rz1 * cosSX;
        const rx = rx1 * cosSZ - ry1 * sinSZ;
        const ry = rx1 * sinSZ + ry1 * cosSZ;

        const persp = 2.6 / (2.6 - rz * 0.62);
        const px = cx + rx * baseR * persp;
        const py = cy + ry * baseR * persp;
        const depthNorm = Math.max(0, Math.min(1, (rz + 1.08) / 2.16));
        const crest = 0.5 + 0.5 * (rx * fdx + ry * fdy + rz * fdz);
        const focus = depthNorm * 0.6 + crest * 0.4;
        const twinkle = reduced ? 1 : 0.86 + 0.14 * Math.sin(twinklePhase + pt.phi * 1.3);

        // Delicate hierarchy: sparse crisp anchor nodes + airy translucent gossamer dust inside open sphere.
        const prominence = pt.anchor ? focus * 0.92 + 0.08 : focus * 0.34;
        const baseDot = pt.anchor ? 0.62 + 0.96 * Math.pow(focus, 1.15) : 0.38 + 0.54 * depthNorm;
        const radius = baseDot * (pt.weight || 1) * (1 + 0.08 * speakMix);
        const rawAlpha = pt.anchor
          ? 0.28 + 0.62 * Math.pow(focus, 1.15)
          : 0.1 + 0.28 * Math.pow(depthNorm, 1.35);
        const alpha = rawAlpha * twinkle * (1 - 0.4 * muteMix);

        const buf = projBuf[i];
        buf.x = px;
        buf.y = py;
        buf.z = rz;
        buf.r = radius;
        buf.alpha = alpha;
        buf.tone = pt.tone || 0;
        buf.depth = depthNorm;
        buf.prom = prominence;
      }

      const showSpores = thinkMix > 0.01;
      if (showSpores) {
        for (let i = 0; i < haloSpores.length; i++) {
          const sp = haloSpores[i];
          const u = reduced ? (sp.phase * 0.7 + 0.15) % 1 : (t * sp.speed + sp.phase) % 1;
          const radialEase = 1 - Math.pow(1 - u, 1.4);
          const breathWave = reduced ? 0 : Math.sin(t * 2.0 - u * 1.7 + sp.phase * 3.1) * 1.4;
          const rad = 21.8 + radialEase * 17.2 + breathWave;
          const swirl = reduced ? 0 : t * sp.drift + 0.16 * Math.sin(t * 1.15 + sp.phase * 6.28);
          const cosW = Math.cos(swirl);
          const sinW = Math.sin(swirl);
          const ux = sp.dx * cosW - sp.dy * sinW;
          const uy = sp.dx * sinW + sp.dy * cosW;
          const persp = 2.6 / (2.6 - sp.dz * 0.45);
          const lifeFade = Math.pow(Math.sin(Math.PI * u), 1.35);

          const out = sporeBuf[i];
          out.x = cx + ux * rad * persp;
          out.y = cy + uy * rad * persp;
          out.dz = sp.dz;
          out.r = sp.size * (0.85 + 0.22 * (1 - u));
          out.alpha = lifeFade * (0.3 + 0.44 * ((sp.dz + 1) * 0.5)) * thinkMix * (1 - 0.44 * muteMix);
          out.tone = sp.tone;
        }
      }

      const indices = projBuf.map((_, idx) => idx);
      indices.sort((a, b) => projBuf[a].z - projBuf[b].z);

      const dark = isDarkTheme(doc, win);
      const palette = buildOrbPalette(dark, muteMix);

      ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx2d.clearRect(0, 0, cssSize, cssSize);

      // Back fine outward-breathing micro-spores (clean transparent backdrop, zero dark smear halo)
      if (showSpores) {
        drawHaloSporesPass(false, palette);
      }

      // Gossamer constellation hairlines connecting only active front anchor clusters for airy open interior
      const maxDistSq = 20.0 * 20.0;
      ctx2d.lineWidth = 0.55;
      for (let i = 0; i < indices.length; i++) {
        const a = projBuf[indices[i]];
        if (a.z < -0.05 || a.prom < 0.36) continue;
        let links = 0;
        for (let j = i + 1; j < indices.length && links < 2; j++) {
          const b = projBuf[indices[j]];
          if (b.z < -0.05 || b.prom < 0.36) continue;
          const dx = a.x - b.x;
          const dy = a.y - b.y;
          const d2 = dx * dx + dy * dy;
          if (d2 < maxDistSq) {
            const lineAlpha = (1 - d2 / maxDistSq) * Math.min(a.alpha, b.alpha) * (dark ? 0.36 : 0.32);
            ctx2d.strokeStyle = formatRgba(palette.ink, palette.prussian, 0.58, lineAlpha);
            ctx2d.beginPath();
            ctx2d.moveTo(a.x, a.y);
            ctx2d.lineTo(b.x, b.y);
            ctx2d.stroke();
            links++;
          }
        }
      }

      // Depth-sorted feather-light spheres in Ink Blue & Prussian Blue
      for (let i = 0; i < indices.length; i++) {
        const p = projBuf[indices[i]];
        const mixT = Math.min(1, p.tone * 0.5 + p.depth * 0.5 + 0.14 * speakMix + 0.12 * thinkMix);
        ctx2d.fillStyle = formatRgba(palette.ink, palette.prussian, mixT, p.alpha);
        ctx2d.beginPath();
        ctx2d.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx2d.fill();
      }

      // Front fine outward-breathing micro-spores
      if (showSpores) {
        drawHaloSporesPass(true, palette);
      }
    }

    function startRaf() {
      if (rafId || typeof win?.requestAnimationFrame !== 'function') {
        drawFrame(0.016);
        return;
      }
      const step = (ts) => {
        if (isDestroyed() || !rootEl || (!activeCall && !previewMode)) {
          rafId = 0;
          return;
        }
        const dt = lastFrameTs ? Math.min(0.05, Math.max(0.004, (ts - lastFrameTs) / 1000)) : 0.016;
        lastFrameTs = ts;
        drawFrame(dt);
        rafId = win.requestAnimationFrame(step);
      };
      rafId = win.requestAnimationFrame(step);
    }

    function ensureDom() {
      if (rootEl && rootEl.isConnected) return rootEl;
      if (!doc?.body || typeof doc.createElement !== 'function') return null;

      const stale = doc.querySelectorAll?.(`[data-testid="${ORB_ROOT_TESTID}"]`) || [];
      for (let i = 0; i < stale.length; i++) stale[i]?.remove?.();

      const rootNode = doc.createElement('div');
      rootNode.className = 'ag-cmp-voice-root';
      rootNode.setAttribute('data-testid', ORB_ROOT_TESTID);
      markNoTr(rootNode);

      const orbBtn = doc.createElement('button');
      orbBtn.type = 'button';
      orbBtn.className = 'ag-cmp-voice-orb-btn';
      orbBtn.setAttribute('data-testid', 'ag-cmp-voice-orb-trigger');

      const canvas = doc.createElement('canvas');
      canvas.className = 'ag-cmp-voice-canvas';
      canvas.setAttribute('aria-hidden', 'true');
      canvas.width = 96;
      canvas.height = 96;
      orbBtn.appendChild(canvas);

      const dotsWrap = doc.createElement('span');
      dotsWrap.className = 'ag-cmp-voice-dots';
      dotsWrap.setAttribute('data-testid', 'ag-cmp-voice-dots');
      dotsWrap.setAttribute('aria-hidden', 'true');
      const createdDots = [];
      for (let dIdx = 0; dIdx < 3; dIdx++) {
        const dEl = doc.createElement('span');
        dEl.className = 'ag-cmp-voice-wave-dot';
        dotsWrap.appendChild(dEl);
        createdDots.push(dEl);
      }
      orbBtn.appendChild(dotsWrap);

      const pill = doc.createElement('div');
      pill.className = 'ag-cmp-voice-pill';
      pill.setAttribute('data-testid', 'ag-cmp-voice-pill');
      pill.setAttribute('data-open', '0');

      const metaWrap = doc.createElement('div');
      metaWrap.className = 'ag-cmp-voice-meta';
      const dot = doc.createElement('span');
      dot.className = 'ag-cmp-voice-dot';
      const lbl = doc.createElement('span');
      lbl.className = 'ag-cmp-voice-lbl';
      const timer = doc.createElement('span');
      timer.className = 'ag-cmp-voice-timer';
      metaWrap.appendChild(dot);
      metaWrap.appendChild(lbl);
      metaWrap.appendChild(timer);

      const makeAction = (testId, iconEl, onClick) => {
        const b = doc.createElement('button');
        b.type = 'button';
        b.className = 'ag-cmp-voice-btn';
        b.setAttribute('data-testid', testId);
        b.appendChild(iconEl);
        b.addEventListener('click', (ev) => {
          ev.stopPropagation();
          onClick();
        });
        return b;
      };

      const micBtn = makeAction('ag-cmp-voice-mic', buildMicSvg(doc, false), () => {
        activeCall?.micBtn?.click?.();
        setTimeout(() => sync(), 40);
      });
      const speakerBtn = makeAction('ag-cmp-voice-speaker', buildSpeakerSvg(doc, false), () => {
        activeCall?.speakerBtn?.click?.();
        setTimeout(() => sync(), 40);
      });
      renderedMicMuted = false;
      renderedSpeakerMuted = false;
      const nativeBtn = makeAction('ag-cmp-voice-native', buildNativeBarSvg(doc), () => {
        showNativeBar = !showNativeBar;
        sync();
      });

      const endBtn = doc.createElement('button');
      endBtn.type = 'button';
      endBtn.className = 'ag-cmp-voice-end';
      endBtn.setAttribute('data-testid', 'ag-cmp-voice-end');
      endBtn.appendChild(buildCloseSvg(doc));
      const endLbl = doc.createElement('span');
      endBtn.appendChild(endLbl);
      endBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        pillPinned = false;
        showNativeBar = false;
        activeCall?.endBtn?.click?.();
        setTimeout(() => sync(), 60);
      });

      pill.appendChild(metaWrap);
      pill.appendChild(micBtn);
      pill.appendChild(speakerBtn);
      pill.appendChild(nativeBtn);
      pill.appendChild(endBtn);

      rootNode.appendChild(pill);
      rootNode.appendChild(orbBtn);

      rootNode.addEventListener('mouseenter', () => {
        clearHidePillTimer();
        orbHovered = true;
        hoverDismissed = false;
        updatePillVisibility();
      });
      rootNode.addEventListener('mouseleave', () => {
        clearHidePillTimer();
        hidePillTimer = setTimeout(() => {
          hidePillTimer = 0;
          orbHovered = false;
          hoverDismissed = false;
          updatePillVisibility();
        }, 180);
      });

      orbBtn.addEventListener('pointerdown', (ev) => {
        if (ev.button !== 0 || resolveVisualMode() === 'ambient') return;
        clearSuppressClickTimer();
        suppressNextClick = false;
        const rect = rootNode.getBoundingClientRect?.() || { left: 100, top: 100 };
        dragState = {
          startX: ev.clientX,
          startY: ev.clientY,
          origLeft: rect.left,
          origTop: rect.top,
          moved: false,
        };
      });

      const onPointerMove = (ev) => {
        if (!dragState || !rootNode.isConnected) return;
        const dx = ev.clientX - dragState.startX;
        const dy = ev.clientY - dragState.startY;
        if (!dragState.moved && Math.hypot(dx, dy) > 5) {
          dragState.moved = true;
          updatePillVisibility();
        }
        if (dragState.moved) {
          customPos = clampPos(dragState.origLeft + dx, dragState.origTop + dy);
          applyRootPosition();
        }
      };

      const onPointerUp = () => {
        if (!dragState) return;
        const wasMoved = dragState.moved;
        dragState = null;
        if (wasMoved) {
          suppressNextClick = true;
          clearSuppressClickTimer();
          suppressClickTimer = setTimeout(() => {
            suppressClickTimer = 0;
            suppressNextClick = false;
          }, 120);
          if (customPos) writeSavedPos(customPos);
        }
        updatePillVisibility();
      };

      win?.addEventListener?.('pointermove', onPointerMove);
      win?.addEventListener?.('pointerup', onPointerUp);
      win?.addEventListener?.('pointercancel', onPointerUp);

      orbBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (dragState?.moved || suppressNextClick) {
          suppressNextClick = false;
          clearSuppressClickTimer();
          return;
        }
        const wasOpen = isPillOpen();
        clearHidePillTimer();
        if (wasOpen) {
          pillPinned = false;
          hoverDismissed = orbHovered;
        } else {
          pillPinned = true;
          hoverDismissed = false;
        }
        updatePillVisibility();
      });

      doc.body.appendChild(rootNode);
      rootEl = rootNode;
      orbBtnEl = orbBtn;
      canvasEl = canvas;
      dotEls = createdDots;
      try {
        ctx2d = canvas.getContext?.('2d') || null;
      } catch {
        ctx2d = null;
      }
      pillEl = pill;
      statusDotEl = dot;
      statusLblEl = lbl;
      timerEl = timer;
      micBtnEl = micBtn;
      speakerBtnEl = speakerBtn;
      nativeBtnEl = nativeBtn;
      endBtnEl = endBtn;
      rootEl._onPointerMove = onPointerMove;
      rootEl._onPointerUp = onPointerUp;
      applyRootPosition();
      return rootEl;
    }

    function unmount() {
      stopRaf();
      clearHidePillTimer();
      clearSuppressClickTimer();
      clearUnmountGraceTimer();
      restoreTrackedHost();
      removeAmbientAura();
      if (rootEl) {
        if (rootEl._onPointerMove) win?.removeEventListener?.('pointermove', rootEl._onPointerMove);
        if (rootEl._onPointerUp) {
          win?.removeEventListener?.('pointerup', rootEl._onPointerUp);
          win?.removeEventListener?.('pointercancel', rootEl._onPointerUp);
        }
        rootEl.remove?.();
      }
      rootEl = null;
      orbBtnEl = null;
      canvasEl = null;
      ctx2d = null;
      dotEls = [];
      pillEl = null;
      statusDotEl = null;
      statusLblEl = null;
      timerEl = null;
      micBtnEl = null;
      speakerBtnEl = null;
      nativeBtnEl = null;
      endBtnEl = null;
      activeCall = null;
      dragState = null;
      pillPinned = false;
      orbHovered = false;
      hoverDismissed = false;
      suppressNextClick = false;
      showNativeBar = false;
      renderedMicMuted = null;
      renderedSpeakerMuted = null;
      speechImpulse = 0;
      speechEnv = 0;
      dotWavePhase = 0;
      ambientBreathPhase = 0;
      ambientSpeakPhase = 0;
      flowTime = 0;
      ripplePhase = 0;
      twinklePhase = 0;
      lastStatusSig = '';
      posSyncAccum = 0;
      lastAmbientPos = null;
    }

    function sync() {
      if (isDestroyed() || !getEnabled()) {
        unmount();
        return false;
      }

      const detected = findVoiceCallBar(doc);
      if (!detected && !previewMode) {
        const hostStillAlive = Boolean(
          trackedHostEl &&
            trackedHostEl.isConnected &&
            !isElementHidden(trackedHostEl) &&
            ((trackedHostEl.children?.length || 0) > 0 || String(trackedHostEl.textContent || '').trim().length > 0),
        );
        if (hostStillAlive) {
          if (!showNativeBar) {
            trackedHostEl.removeAttribute?.(CLEAN_ATTR);
            setAttrIfChanged(trackedHostEl, HIDDEN_ATTR, '1');
          }
          if (!unmountGraceTimer) {
            unmountGraceTimer = setTimeout(() => {
              unmountGraceTimer = 0;
              if (isDestroyed()) return;
              if (!findVoiceCallBar(doc) && !previewMode) unmount();
              else sync();
            }, 380);
          }
          return true;
        }
        unmount();
        return false;
      }

      if (detected) clearUnmountGraceTimer();
      activeCall = detected;
      const orbNode = ensureDom();
      if (!orbNode) return false;

      if (detected) {
        let targetHost = detected.hostContainer;
        if (
          trackedHostEl &&
          trackedHostEl !== detected.hostContainer &&
          trackedHostEl.isConnected &&
          isNodeInside(trackedHostEl, detected.barEl) &&
          !isNodeInside(detected.hostContainer, trackedHostEl) &&
          !containsForbiddenBoundary(trackedHostEl, doc)
        ) {
          targetHost = trackedHostEl;
        }
        if (trackedHostEl !== targetHost) {
          restoreTrackedHost();
          trackedHostEl = targetHost;
          attachHostObserver(trackedHostEl);
        } else if (!hostObserver) {
          attachHostObserver(trackedHostEl);
        }
        const keepNativeVisible = Boolean(showNativeBar);
        if (keepNativeVisible) {
          trackedHostEl.removeAttribute?.(HIDDEN_ATTR);
          setAttrIfChanged(trackedHostEl, CLEAN_ATTR, '1');
        } else {
          trackedHostEl.removeAttribute?.(CLEAN_ATTR);
          setAttrIfChanged(trackedHostEl, HIDDEN_ATTR, '1');
        }
      } else {
        restoreTrackedHost();
      }

      const isTurn = Boolean(hasRunningTurn());
      currentMode = previewMode
        ? previewMode
        : deriveVoiceMode({
            speakerLabel: detected?.speakerLabel || '',
            statusText: detected?.statusText || '',
            isListeningPromptOnly: detected?.isListeningPromptOnly,
            isTurnRunning: isTurn,
            isMuted: Boolean(detected?.isMuted),
          });

      const visualMode = resolveVisualMode();
      setAttrIfChanged(orbNode, 'data-visual', visualMode);
      setAttrIfChanged(orbNode, 'data-mode', currentMode);
      const statusSig = activeCall ? `${activeCall.speakerLabel || ''}|${activeCall.statusText || ''}` : '';
      if (currentMode === 'speaking' && statusSig && statusSig !== lastStatusSig) {
        speechImpulse = 1;
      }
      lastStatusSig = statusSig;
      ensureAmbientAura();

      const txt = getText();
      setAttrIfChanged(orbBtnEl, 'aria-label', txt.voiceOrbTitle || 'Voice call');
      if (statusLblEl) {
        const modeText =
          currentMode === 'speaking'
            ? txt.voiceOrbSpeaking || 'Speaking'
            : currentMode === 'thinking'
              ? txt.voiceOrbThinking || 'Thinking'
              : currentMode === 'muted'
                ? txt.voiceOrbMuted || 'Muted'
                : txt.voiceOrbListening || 'Listening';
        setTextIfChanged(statusLblEl, modeText);
      }
      setTextIfChanged(timerEl, detected?.timerText || '00:00');
      setAttrIfChanged(statusDotEl, 'data-mode', currentMode);

      if (micBtnEl) {
        const muted = currentMode === 'muted' || Boolean(detected?.isMuted);
        setAttrIfChanged(micBtnEl, 'data-active', muted ? '1' : '0');
        setAttrIfChanged(micBtnEl, 'title', txt.voiceOrbMute || 'Toggle microphone');
        if (renderedMicMuted !== muted) {
          renderedMicMuted = muted;
          micBtnEl.textContent = '';
          micBtnEl.appendChild(buildMicSvg(doc, muted));
        }
      }
      if (speakerBtnEl) {
        const speakerMuted = Boolean(detected?.isSpeakerMuted);
        setAttrIfChanged(speakerBtnEl, 'data-active', speakerMuted ? '1' : '0');
        setAttrIfChanged(speakerBtnEl, 'title', txt.voiceOrbSpeaker || 'Toggle speaker');
        if (renderedSpeakerMuted !== speakerMuted) {
          renderedSpeakerMuted = speakerMuted;
          speakerBtnEl.textContent = '';
          speakerBtnEl.appendChild(buildSpeakerSvg(doc, speakerMuted));
        }
      }
      setAttrIfChanged(nativeBtnEl, 'data-active', showNativeBar ? '1' : '0');
      setAttrIfChanged(nativeBtnEl, 'title', txt.voiceOrbNativeBar || 'Toggle native controls');
      if (endBtnEl) setTextIfChanged(endBtnEl.children?.[1], txt.voiceOrbEnd || 'End');

      applyRootPosition();
      updatePillVisibility();
      startRaf();
      return true;
    }

    function setPreviewMode(mode) {
      previewMode = ['listening', 'speaking', 'thinking', 'muted'].includes(mode) ? mode : '';
      return sync();
    }

    function destroy() {
      previewMode = '';
      unmount();
    }

    return {
      sync,
      setPreviewMode,
      destroy,
      isCallActive: () => Boolean(activeCall || (trackedHostEl && trackedHostEl.isConnected)),
      getDebugState: () => ({
        active: Boolean(rootEl && rootEl.isConnected),
        visualMode: resolveVisualMode(),
        ambientMounted: Boolean(ambientEl && ambientEl.isConnected),
        mode: currentMode,
        previewMode,
        showNativeBar,
        hasCallBar: Boolean(activeCall),
        hostLocked: Boolean(trackedHostEl && trackedHostEl.isConnected),
        rafActive: Boolean(rafId),
        timerText: activeCall?.timerText || '',
      }),
    };
  }

  const api = {
    ORB_ROOT_TESTID,
    AMBIENT_TESTID,
    HIDDEN_ATTR,
    CLEAN_ATTR,
    AMBIENT_ATTR,
    findVoiceCallBar,
    deriveVoiceMode,
    createOrbParticles,
    createVoiceOrbController,
  };

  if (typeof module === 'object' && module.exports) module.exports = api;
  G.__agCompanionVoiceOrb = api;
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this);
