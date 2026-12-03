(function (root) {
  'use strict';
  const G = root || (typeof globalThis !== 'undefined' ? globalThis : window);
  if (!G) return;

  const WIDGET_TESTID = 'ag-cmp-followup-widget';
  const NAV_TESTID = 'ag-cmp-followup-nav';
  const PAGE_TESTID = 'ag-cmp-followup-page';
  const SVG_NS = 'http://www.w3.org/2000/svg';

  const NO_TR_ATTRS = [
    ['translate', 'no'],
    ['data-no-translate', 'true'],
    ['data-ag-localization-skip', 'true'],
    ['data-agy-no-translate', 'true'],
    ['data-antigravity-zh-skip', '1'],
    ['data-ag-no-i18n', ''],
    ['data-ag-owned', '1'],
  ];

  const PREFIX_RE = /^(?:TODO|FOLLOW[- ]?UP|MEMO|待办|跟进|备忘)\s*[:：]\s*(.+)$/i;

  function cleanTitle(raw, maxLen = 88) {
    const singleLine = String(raw || '')
      .replace(/\r?\n+/g, ' ')
      .replace(/\s+/g, ' ')
      .replace(/^[\s\-–—,:：;；"'`]+|[\s\-–—,:：;；"'`]+$/g, '')
      .trim();
    if (singleLine.length <= maxLen) return singleLine;
    return singleLine.slice(0, maxLen - 1).trimEnd() + '…';
  }

  function firstLeafText(node) {
    if (!node) return '';
    if (node.nodeType === 3) return String(node.nodeValue ?? node.textContent ?? '').trim();
    if (String(node.tagName || '').toLowerCase() === 'svg') return '';
    const children = node.childNodes?.length ? Array.from(node.childNodes) : Array.from(node.children || []);
    if (children.length === 0) return String(node.textContent || '').trim().split('\n')[0];
    for (const ch of children) {
      const t = firstLeafText(ch);
      if (t) return t;
    }
    return '';
  }

  function detectFollowupCandidate(rawText) {
    const cleaned = String(rawText || '')
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/`[^`\n]+`/g, ' ')
      .trim();
    if (!cleaned || cleaned.length < 4) {
      return { matched: false, title: '', trigger: '' };
    }
    const lines = cleaned.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    for (const line of lines) {
      const m = PREFIX_RE.exec(line);
      if (m && m[1]) {
        const title = cleanTitle(m[1]);
        if (title.length >= 3) return { matched: true, title, trigger: 'prefix' };
      }
    }
    return { matched: false, title: '', trigger: '' };
  }

  function buildContinuePrompt(item, i18nLocale) {
    const title = String(item?.title || '').trim();
    const convTitle = String(item?.conversationTitle || '').trim();
    if (typeof i18nLocale?.followupContinuePrompt === 'function') {
      return i18nLocale.followupContinuePrompt(title, convTitle);
    }
    return convTitle
      ? `Follow up on: "${title}" (from conversation: ${convTitle}).`
      : `Follow up on: "${title}".`;
  }

  function markNoTr(el) {
    if (el && typeof el.setAttribute === 'function') {
      for (const [k, v] of NO_TR_ATTRS) el.setAttribute(k, v);
    }
    return el;
  }

  function setAttrIfChanged(el, name, val) {
    if (el && el.getAttribute?.(name) !== val) el.setAttribute?.(name, val);
  }

  function removeAttrIfPresent(el, name) {
    if (el && el.hasAttribute?.(name)) el.removeAttribute?.(name);
  }

  function directChildIn(parent, el) {
    if (!parent || !el) return null;
    if (typeof parent.contains === 'function' && !parent.contains(el)) return null;
    let cur = el;
    while (cur && cur.parentElement && cur.parentElement !== parent) {
      cur = cur.parentElement;
    }
    return cur?.parentElement === parent ? cur : null;
  }

  function isAfterInParent(parent, beforeEl, targetEl) {
    if (!parent || !beforeEl || !targetEl || targetEl.parentElement !== parent) return false;
    if (typeof beforeEl.compareDocumentPosition === 'function') {
      return Boolean(beforeEl.compareDocumentPosition(targetEl) & 4);
    }
    const children = Array.from(parent.children || []);
    const iBefore = children.indexOf(beforeEl);
    const iTarget = children.indexOf(targetEl);
    return iBefore >= 0 && iTarget > iBefore;
  }

  let sparkSeq = 0;

  function svgEl(doc, tag, attrs = {}) {
    const el = typeof doc.createElementNS === 'function' ? doc.createElementNS(SVG_NS, tag) : doc.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v !== undefined && v !== null) el.setAttribute(k, String(v));
    }
    return el;
  }

  function svgPaths(doc, paths, { width = 12, height = 12, viewBox = '0 0 24 24', strokeWidth = '1.9' } = {}) {
    const svg = svgEl(doc, 'svg', {
      viewBox,
      width,
      height,
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': strokeWidth,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true',
    });
    for (const d of paths) {
      svg.appendChild(svgEl(doc, 'path', { d }));
    }
    return svg;
  }

  function svgIcon(doc, pathD, opts) {
    return svgPaths(doc, [pathD], opts);
  }

  function dayKeyLocal(ms) {
    const d = new Date(Number.isFinite(Number(ms)) ? Number(ms) : Date.now());
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function dayShortLabel(ms) {
    const d = new Date(Number.isFinite(Number(ms)) ? Number(ms) : Date.now());
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${m}/${day}`;
  }

  function computeFollowupAnalytics(items = [], { nowMs = Date.now(), activeConversationId = '', days = 14 } = {}) {
    const list = Array.isArray(items) ? items : [];
    const safeNow = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
    const dayCount = Math.max(1, Math.min(60, Math.floor(Number(days) || 14)));
    const anchorDate = new Date(safeNow);
    const dailyBuckets = [];
    const bucketByKey = new Map();

    for (let offset = dayCount - 1; offset >= 0; offset--) {
      const noon = new Date(anchorDate.getFullYear(), anchorDate.getMonth(), anchorDate.getDate() - offset, 12, 0, 0, 0);
      const dayKey = dayKeyLocal(noon.getTime());
      const bucket = {
        dayKey,
        shortLabel: dayShortLabel(noon.getTime()),
        created: 0,
        completed: 0,
        activeDelta: 0,
      };
      dailyBuckets.push(bucket);
      bucketByKey.set(dayKey, bucket);
    }

    const todayKey = dayKeyLocal(safeNow);
    const sevenDaysAgo = safeNow - 7 * 86_400_000;
    let openCount = 0;
    let doneCount = 0;
    let agentOpenCount = 0;
    let manualOpenCount = 0;
    let ruleOpenCount = 0;
    let doneLast7d = 0;
    let createdToday = 0;
    let activeChatOpenCount = 0;
    let standaloneCount = 0;
    let withNoteCount = 0;
    const chatIds = new Set();

    for (const it of list) {
      if (!it || typeof it !== 'object') continue;
      const isDone = it.status === 'done';
      if (isDone) {
        doneCount++;
      } else {
        openCount++;
        if (it.source === 'agent') agentOpenCount++;
        else if (it.source === 'rule') ruleOpenCount++;
        else manualOpenCount++;
        if (activeConversationId && it.conversationId === activeConversationId) {
          activeChatOpenCount++;
        }
      }

      if (it.conversationId) chatIds.add(it.conversationId);
      else standaloneCount++;

      if (String(it.note || '').trim()) withNoteCount++;

      const cMs = Number(it.createdAtMs);
      if (Number.isFinite(cMs)) {
        const cKey = dayKeyLocal(cMs);
        if (cKey === todayKey) createdToday++;
        const cBucket = bucketByKey.get(cKey);
        if (cBucket) {
          cBucket.created++;
          cBucket.activeDelta++;
        }
      }

      if (isDone) {
        const dMs = Number(it.completedAtMs || it.updatedAtMs);
        if (Number.isFinite(dMs)) {
          if (dMs >= sevenDaysAgo) doneLast7d++;
          const dBucket = bucketByKey.get(dayKeyLocal(dMs));
          if (dBucket) {
            dBucket.completed++;
            dBucket.activeDelta++;
          }
        }
      }
    }

    const totalCount = openCount + doneCount;
    const completionRate = totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 0;
    let created14d = 0;
    let completed14d = 0;
    for (const b of dailyBuckets) {
      created14d += b.created;
      completed14d += b.completed;
    }

    return {
      openCount,
      doneCount,
      totalCount,
      agentOpenCount,
      manualOpenCount,
      ruleOpenCount,
      completionRate,
      doneLast7d,
      createdToday,
      linkedConversationCount: chatIds.size,
      activeChatOpenCount,
      standaloneCount,
      withNoteCount,
      dailyBuckets,
      created14d,
      completed14d,
    };
  }

  function filterFollowupItems(
    items = [],
    { statusFilter = 'open', sourceFilter = 'all', searchQuery = '', activeConversationId = '' } = {},
  ) {
    const list = Array.isArray(items) ? items : [];
    const q = String(searchQuery || '').trim().toLowerCase();
    return list.filter((it) => {
      if (!it || typeof it !== 'object') return false;
      const isDone = it.status === 'done';
      if (statusFilter === 'open' && isDone) return false;
      if (statusFilter === 'done' && !isDone) return false;

      if (sourceFilter === 'current_chat') {
        if (!activeConversationId || it.conversationId !== activeConversationId) return false;
      } else if (sourceFilter === 'agent') {
        if (it.source !== 'agent') return false;
      } else if (sourceFilter === 'manual') {
        if (it.source !== 'manual') return false;
      } else if (sourceFilter === 'rule') {
        if (it.source !== 'rule') return false;
      }

      if (q) {
        const haystack = `${it.title || ''}\n${it.note || ''}\n${it.conversationTitle || ''}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }

  function formatRelativeTime(tsMs, nowMs = Date.now(), txt = {}) {
    const ts = Number(tsMs);
    if (!Number.isFinite(ts) || ts <= 0) return '';
    const diff = Math.max(0, Number(nowMs) - ts);
    if (diff < 60_000) return txt.followupTimeJustNow || 'Just now';
    if (diff < 3_600_000) {
      const m = Math.max(1, Math.floor(diff / 60_000));
      return typeof txt.followupTimeMinAgo === 'function' ? txt.followupTimeMinAgo(m) : `${m}m ago`;
    }
    if (diff < 86_400_000) {
      const h = Math.max(1, Math.floor(diff / 3_600_000));
      return typeof txt.followupTimeHourAgo === 'function' ? txt.followupTimeHourAgo(h) : `${h}h ago`;
    }
    const d = new Date(ts);
    const nowD = new Date(Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now());
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return d.getFullYear() === nowD.getFullYear() ? `${mm}/${dd}` : `${d.getFullYear()}/${mm}/${dd}`;
  }

  function buildSparklineSvg(doc, values = [], { tone = 'primary', width = 200, height = 34 } = {}) {
    const svg = svgEl(doc, 'svg', {
      viewBox: `0 0 ${width} ${height}`,
      preserveAspectRatio: 'none',
      class: 'ag-cmp-spark',
      'data-tone': tone,
      'aria-hidden': 'true',
    });
    const nums = (Array.isArray(values) ? values : []).map((v) => Math.max(0, Number(v) || 0));
    const maxVal = nums.length ? Math.max(...nums) : 0;
    const baselineY = height - 3;

    if (maxVal <= 0 || nums.length < 2) {
      svg.appendChild(
        svgEl(doc, 'path', {
          d: `M 0 ${baselineY} L ${width} ${baselineY}`,
          fill: 'none',
          stroke: 'currentColor',
          'stroke-width': '1.25',
          'stroke-opacity': '0.26',
          'stroke-linecap': 'round',
        }),
      );
      return svg;
    }

    const padTop = 4;
    const spanY = Math.max(4, baselineY - padTop);
    const padX = 2;
    const spanX = Math.max(10, width - padX * 2);
    const pts = nums.map((val, idx) => {
      const x = padX + (idx / (nums.length - 1)) * spanX;
      const y = baselineY - (val / maxVal) * spanY;
      return { x, y };
    });

    const gradId = `ag-cmp-spark-${++sparkSeq}-${tone}`;
    const defs = svgEl(doc, 'defs');
    const grad = svgEl(doc, 'linearGradient', { id: gradId, x1: '0', y1: '0', x2: '0', y2: '1' });
    grad.appendChild(svgEl(doc, 'stop', { offset: '0%', 'stop-color': 'currentColor', 'stop-opacity': '0.22' }));
    grad.appendChild(svgEl(doc, 'stop', { offset: '100%', 'stop-color': 'currentColor', 'stop-opacity': '0' }));
    defs.appendChild(grad);
    svg.appendChild(defs);

    const lineStr = pts.map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
    const areaStr = `${lineStr} L ${pts[pts.length - 1].x.toFixed(1)} ${baselineY.toFixed(1)} L ${pts[0].x.toFixed(1)} ${baselineY.toFixed(1)} Z`;

    svg.appendChild(svgEl(doc, 'path', { d: areaStr, fill: `url(#${gradId})`, stroke: 'none' }));
    svg.appendChild(
      svgEl(doc, 'path', {
        d: lineStr,
        fill: 'none',
        stroke: 'currentColor',
        'stroke-width': '1.6',
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
      }),
    );

    const last = pts[pts.length - 1];
    if (nums[nums.length - 1] > 0) {
      svg.appendChild(svgEl(doc, 'circle', { cx: last.x.toFixed(1), cy: last.y.toFixed(1), r: '2.2', fill: 'currentColor' }));
    }
    return svg;
  }

  function findRouter(doc) {
    if (!doc) return null;
    const sources = [
      doc.querySelector('[aria-label="Message input"], [data-agy-original-aria-label="Message input"]'),
      doc.querySelector('[data-testid="settings-button"]'),
      doc.querySelector('#root')?.firstElementChild,
    ];
    for (const el of sources) {
      if (!el) continue;
      let fk = '';
      try {
        fk = Object.keys(el).find((k) => k.startsWith('__reactFiber$')) || '';
      } catch {}
      for (let node = fk ? el[fk] : null; node; node = node.return) {
        const v = node.memoizedProps?.value ?? node.memoizedProps;
        if (v && typeof v.navigate === 'function' && typeof v.buildRouteTree === 'function') return v;
        for (let d = node.dependencies?.firstContext; d; d = d.next) {
          const mv = d.memoizedValue;
          if (mv && typeof mv.navigate === 'function' && typeof mv.buildRouteTree === 'function') return mv;
        }
      }
    }
    return null;
  }

  function createFollowupController(opts = {}) {
    const doc = opts.doc || (typeof document !== 'undefined' ? document : null);
    const win = opts.win || (typeof window !== 'undefined' ? window : G);
    const isDestroyed = typeof opts.isDestroyed === 'function' ? opts.isDestroyed : () => false;
    const getEnabled = typeof opts.getEnabled === 'function' ? opts.getEnabled : () => true;
    const getStore = typeof opts.getStore === 'function' ? opts.getStore : () => null;
    const getLang = typeof opts.getLang === 'function' ? opts.getLang : () => 'zh-CN';
    const rpcCall = typeof opts.rpcCall === 'function' ? opts.rpcCall : async () => null;

    let fuState = {
      collapsed: Boolean(opts.initialFollowups?.collapsed),
      showCompleted: Boolean(opts.initialFollowups?.showCompleted),
      items: Array.isArray(opts.initialFollowups?.items) ? opts.initialFollowups.items : [],
    };
    let showSidebarWidget = opts.showSidebarWidget !== false;

    // Native sidebar nav item
    let navBtnEl = null;
    let navLabelEl = null;

    // Right-pane workspace page & persistent Bento shell handles
    let pageEl = null;
    let pageOpen = false;
    let pageTab = 'overview'; // 'overview' | 'memory'
    let pageFilter = 'open'; // 'open' | 'done' | 'all'
    let sourceFilter = 'all'; // 'all' | 'current_chat' | 'agent' | 'manual' | 'rule'
    let searchQuery = '';
    let composeNoteOpen = false;
    let composeLinkActive = true;
    let editingItemId = '';
    let isComposingInput = false;
    let lastPageLang = '';
    let pageRefs = null;
    let capturedContext = { conversationId: '', conversationTitle: '' };
    let lastPathname = win?.location?.pathname || '';

    // Preserved inline sidebar quick-list
    let rootEl = null;
    let toggleEl = null;
    let titleTextEl = null;
    let countEl = null;
    let addBtnEl = null;
    let addRowEl = null;
    let addInputEl = null;
    let listEl = null;
    let footEl = null;

    let toastEl = null;
    let toastTimer = 0;
    let addOpen = false;
    let lastWidgetSig = '';
    let lastSeededCid = '';
    let initialLoaded = Array.isArray(opts.initialFollowups?.items);
    let loadingInit = false;
    const seenSteps = typeof WeakSet === 'function' ? new WeakSet() : new Set();

    function getText() {
      const i18n = G.__agCompanionI18n;
      return i18n ? i18n.getLocale(getLang()) : {};
    }

    function activeConversationContext() {
      const st = getStore()?.getState?.();
      const cs = st?.conversation?.convoState;
      let cid = cs?.type === 'active' ? cs.cascadeId || '' : '';
      if (!cid && win?.location?.pathname) {
        const m = /^\/c\/([a-zA-Z0-9][a-zA-Z0-9_-]{0,127})/.exec(win.location.pathname);
        if (m) cid = m[1];
      }
      let title = '';
      if (cid && st) {
        const entry = st.trajectorySummaries?.summaries?.[cid] ?? st.cascadeTrajectorySummaries?.[cid] ?? null;
        title = String(entry?.summary?.title || entry?.title || '').trim();
      }
      if (!title && cid && doc) {
        const candidates = Array.from(doc.querySelectorAll?.(`a[href="/c/${cid}"]`) || []);
        const preferred =
          candidates.find((a) => !a.closest?.('[data-agy-powertools-root]')) ||
          candidates[0] ||
          doc.querySelector(`a[href="/c/${cid}"]`);
        title = firstLeafText(preferred);
      }
      return { conversationId: cid, conversationTitle: cleanTitle(title, 64) };
    }

    function showToast(text, undoItemId = '') {
      if (!doc?.body) return;
      clearTimeout(toastTimer);
      toastEl?.remove?.();

      const el = doc.createElement('div');
      el.className = 'ag-cmp-fu-toast';
      el.setAttribute('data-testid', 'ag-cmp-fu-toast');
      markNoTr(el);

      const span = doc.createElement('span');
      span.className = 'ag-cmp-fu-toast-txt';
      span.textContent = text;
      el.appendChild(span);

      if (undoItemId) {
        const btn = doc.createElement('button');
        btn.type = 'button';
        btn.className = 'ag-cmp-fu-toast-undo';
        btn.textContent = getText().followupUndo || 'Undo';
        btn.addEventListener('click', async (ev) => {
          ev.stopPropagation();
          clearTimeout(toastTimer);
          el.remove();
          if (toastEl === el) toastEl = null;
          const res = await rpcCall('followup.delete', { id: undoItemId });
          if (res?.followups) applyFollowupsState(res.followups);
        });
        el.appendChild(btn);
      }

      doc.body.appendChild(el);
      toastEl = el;
      toastTimer = setTimeout(() => {
        el.remove();
        if (toastEl === el) toastEl = null;
      }, 4500);
    }

    async function navigateToConversation(cid) {
      if (!cid) return;
      const router = findRouter(doc);
      if (typeof router?.navigate === 'function') {
        try {
          await router.navigate({ to: '/c/$cascadeId', params: { cascadeId: cid } });
          return;
        } catch {}
      }
      const link = doc?.querySelector?.(`a[href="/c/${cid}"]`);
      if (link && typeof link.click === 'function') {
        link.click();
        return;
      }
      if (win?.location) {
        win.location.assign(`/c/${encodeURIComponent(cid)}`);
      }
    }

    function insertIntoComposer(promptText) {
      const editor =
        doc?.querySelector?.('[data-testid="agent-input-box"] [contenteditable="true"]') ||
        doc?.querySelector?.('[aria-label="Message input"][contenteditable="true"]') ||
        doc?.querySelector?.('[data-agy-original-aria-label="Message input"][contenteditable="true"]');

      if (editor && typeof editor.focus === 'function') {
        try {
          editor.focus();
          const sel = win?.getSelection?.();
          if (sel && doc.createRange) {
            const range = doc.createRange();
            range.selectNodeContents(editor);
            range.collapse(false);
            sel.removeAllRanges();
            sel.addRange(range);
          }
          const prefix = String(editor.textContent || '').trim() ? '\n' : '';
          const payload = prefix + promptText;
          if (typeof doc.execCommand === 'function' && doc.execCommand('insertText', false, payload)) {
            return true;
          }
          if (typeof win?.ClipboardEvent === 'function' && typeof win?.DataTransfer === 'function') {
            const dt = new win.DataTransfer();
            dt.setData('text/plain', payload);
            editor.dispatchEvent(new win.ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt }));
            return true;
          }
        } catch {}
      }

      if (win?.navigator?.clipboard?.writeText) {
        void win.navigator.clipboard.writeText(promptText).catch(() => {});
      }
      showToast(getText().followupCopiedFallback || 'Copied to clipboard');
      return false;
    }

    async function addItem(title, { note = '', source = 'manual', showUndo = false, contextOverride = null } = {}) {
      const clean = cleanTitle(title, 140);
      if (!clean) return null;
      const ctx = contextOverride || activeConversationContext();
      const res = await rpcCall('followup.add', {
        title: clean,
        note,
        conversationId: ctx.conversationId,
        conversationTitle: ctx.conversationTitle,
        source,
      });
      if (res?.followups) applyFollowupsState(res.followups);
      if (res?.item && !res.deduplicated) {
        const txt = getText();
        if (showUndo) {
          showToast(`${txt.followupAutoCapturedToast || 'Auto-saved'}: ${res.item.title}`, res.item.id);
        } else {
          showToast(`${txt.followupAddedToast || 'Saved'}: ${res.item.title}`);
        }
      }
      return res;
    }

    function applyFollowupsState(next) {
      if (!next || typeof next !== 'object') return;
      fuState = {
        collapsed: Boolean(next.collapsed),
        showCompleted: Boolean(next.showCompleted),
        items: Array.isArray(next.items) ? next.items : [],
      };
      renderAll();
    }

    function applySidebarWidgetVisibility(visible) {
      showSidebarWidget = visible;
      if (pageRefs) setAttrIfChanged(pageRefs.sidebarSwitch, 'aria-checked', String(visible));
      renderWidget();
    }

    function applyExternalFollowups(next) {
      if (!next || typeof next !== 'object') return;
      if (typeof next.showSidebarWidget === 'boolean') applySidebarWidgetVisibility(next.showSidebarWidget);
      if (!Array.isArray(next.items)) return;
      const prevIds = new Set(fuState.items.map((it) => it.id));
      const newAgentItem = next.items.find((it) => it && !prevIds.has(it.id) && it.source === 'agent');
      applyFollowupsState(next);
      if (newAgentItem) {
        const txt = getText();
        showToast(`${txt.followupAgentSavedToast || 'Saved to Follow up'}: ${newAgentItem.title}`);
      }
    }

    function cleanupStaleNodes(selector, keepEl = null) {
      const nodes = doc?.querySelectorAll?.(selector);
      if (!nodes) return;
      for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i];
        if (node && node !== keepEl) node.remove?.();
      }
    }

    // --- Mount #1: Native Sidebar Nav Entry (above Customizations & Powertools) ---
    function ensureNavDom() {
      if (!doc || navBtnEl?.isConnected) return navBtnEl;
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = 'ag-cmp-nav-item';
      btn.setAttribute('data-testid', NAV_TESTID);
      markNoTr(btn);

      const iconWrap = doc.createElement('span');
      iconWrap.className = 'ag-cmp-nav-icon';
      iconWrap.appendChild(
        svgPaths(
          doc,
          [
            'M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2',
            'M9 3h6a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z',
            'M9 14l2 2 4-4',
          ],
          { width: 16, height: 16, strokeWidth: '1.7' },
        ),
      );

      const label = doc.createElement('span');
      label.className = 'ag-cmp-nav-label';

      btn.appendChild(iconWrap);
      btn.appendChild(label);
      btn.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        if (pageOpen) closePage();
        else openPage();
      });

      navBtnEl = btn;
      navLabelEl = label;
      return btn;
    }

    function mountNavEntry() {
      if (!doc) return;
      const customizations = doc.querySelector('a[href="/customizations"]');
      const navParent =
        customizations?.parentElement ||
        doc.querySelector('[data-testid="sidebar-navigation-items"]') ||
        null;
      if (!navParent) return;

      const custAnchor = directChildIn(navParent, customizations);
      const btn = ensureNavDom();
      if (!btn) return;
      cleanupStaleNodes(`[data-testid="${NAV_TESTID}"]`, btn);
      if (custAnchor) {
        if (btn.parentElement !== navParent || btn.nextSibling !== custAnchor) {
          navParent.insertBefore(btn, custAnchor);
        }
      } else if (btn.parentElement !== navParent) {
        navParent.appendChild(btn);
      }
    }

    function renderNavEntry() {
      if (!navBtnEl) return;
      const txt = getText();
      const title = txt.followupNavTitle || 'Follow up';
      if (navLabelEl.textContent !== title) navLabelEl.textContent = title;
      setAttrIfChanged(navBtnEl, 'title', title);
      setAttrIfChanged(navBtnEl, 'data-active', pageOpen ? '1' : '0');
      if (pageOpen) setAttrIfChanged(navBtnEl, 'aria-current', 'page');
      else removeAttrIfPresent(navBtnEl, 'aria-current');
    }

    // --- Right-Pane Full Follow-up Workspace Page (Apple / Powertools Bento Style) ---
    function measureRightPane() {
      const mainEl = doc?.querySelector?.('main');
      const mRect = mainEl?.getBoundingClientRect?.();
      if (mRect && mRect.width >= 320 && mRect.height >= 200 && mRect.top >= 24 && mRect.top <= 96) {
        return {
          left: Math.round(mRect.left),
          top: Math.round(mRect.top),
          width: Math.round(mRect.width),
          height: Math.round(mRect.height),
        };
      }

      const vw = Number(win?.innerWidth) || 1280;
      const vh = Number(win?.innerHeight) || 800;
      const sidebar =
        navBtnEl?.closest?.('aside, nav, .bg-sidebar, [data-testid*="sidebar"]') ||
        doc?.querySelector?.('[data-testid="settings-button"]')?.closest?.('aside, nav, .bg-sidebar');
      const sbRect = sidebar?.getBoundingClientRect?.();
      const left = sbRect && sbRect.right > 32 && sbRect.right < vw - 200 ? Math.round(sbRect.right) : 220;

      const header =
        doc?.querySelector?.('[data-testid="titlebar"], header') ||
        doc?.querySelector?.('main')?.previousElementSibling;
      const hRect = header?.getBoundingClientRect?.();
      let top = 40;
      if (hRect && hRect.bottom >= 24 && hRect.bottom <= 72) {
        top = Math.round(hRect.bottom);
      } else {
        const convRect = doc?.querySelector?.('main, [data-testid="conversation-view"]')?.getBoundingClientRect?.();
        if (convRect && convRect.top >= 24 && convRect.top <= 72) top = Math.round(convRect.top);
      }
      return {
        left,
        top,
        width: Math.max(240, vw - left),
        height: Math.max(200, vh - top),
      };
    }

    function positionPage() {
      if (!pageEl || !pageOpen) return;
      const rect = measureRightPane();
      pageEl.style.left = `${rect.left}px`;
      pageEl.style.top = `${rect.top}px`;
      pageEl.style.width = `${rect.width}px`;
      pageEl.style.height = `${rect.height}px`;
    }

    function tileIntensity(count, maxVal) {
      if (!count || count <= 0) return '0';
      const ratio = count / Math.max(1, maxVal);
      if (ratio <= 0.25) return '1';
      if (ratio <= 0.55) return '2';
      if (ratio <= 0.8) return '3';
      return '4';
    }

    function ensurePageDom() {
      if (!doc?.body) return null;
      if (pageEl && pageEl.isConnected && pageRefs) return pageEl;

      const root = doc.createElement('div');
      root.className = 'ag-cmp-page';
      root.setAttribute('data-testid', PAGE_TESTID);
      markNoTr(root);

      // 1. Sticky Translucent Header
      const headerWrap = doc.createElement('div');
      headerWrap.className = 'ag-cmp-page-header-wrap';
      const header = doc.createElement('div');
      header.className = 'ag-cmp-page-header';

      const h1 = doc.createElement('h1');
      h1.className = 'ag-cmp-page-h1';

      const headerRight = doc.createElement('div');
      headerRight.className = 'ag-cmp-page-header-right';

      const topTabs = doc.createElement('div');
      topTabs.className = 'ag-cmp-top-tabs';
      topTabs.setAttribute('role', 'tablist');

      const tabOverviewBtn = doc.createElement('button');
      tabOverviewBtn.type = 'button';
      tabOverviewBtn.className = 'ag-cmp-top-tab';
      tabOverviewBtn.setAttribute('data-testid', 'ag-cmp-page-tab-overview');
      tabOverviewBtn.addEventListener('click', () => {
        if (pageTab !== 'overview') {
          pageTab = 'overview';
          renderPage();
        }
      });

      const tabMemoryBtn = doc.createElement('button');
      tabMemoryBtn.type = 'button';
      tabMemoryBtn.className = 'ag-cmp-top-tab';
      tabMemoryBtn.setAttribute('data-testid', 'ag-cmp-page-tab-memory');
      tabMemoryBtn.addEventListener('click', () => {
        if (pageTab !== 'memory') {
          pageTab = 'memory';
          renderPage();
        }
      });

      topTabs.appendChild(tabOverviewBtn);
      topTabs.appendChild(tabMemoryBtn);

      const sidebarSwitch = doc.createElement('button');
      sidebarSwitch.type = 'button';
      sidebarSwitch.className = 'ag-cmp-sidebar-widget-switch';
      sidebarSwitch.setAttribute('role', 'switch');
      sidebarSwitch.setAttribute('data-testid', 'ag-cmp-page-sidebar-widget-switch');
      sidebarSwitch.addEventListener('click', async () => {
        if (sidebarSwitch.disabled) return;
        sidebarSwitch.disabled = true;
        try {
          const res = await rpcCall('followup.setSidebarWidget', { visible: !showSidebarWidget });
          if (isDestroyed()) return;
          if (typeof res?.showSidebarWidget === 'boolean') {
            applySidebarWidgetVisibility(res.showSidebarWidget);
          } else {
            showToast(getText().followupSidebarWidgetSaveError || 'Could not save the sidebar setting');
          }
        } finally {
          sidebarSwitch.disabled = false;
        }
      });

      const closeBtn = doc.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'ag-cmp-icon-ghost';
      closeBtn.setAttribute('data-testid', 'ag-cmp-page-close');
      closeBtn.appendChild(svgIcon(doc, 'M18 6L6 18M6 6l12 12', { width: 15, height: 15, strokeWidth: '1.85' }));
      closeBtn.addEventListener('click', () => closePage());

      headerRight.appendChild(topTabs);
      headerRight.appendChild(sidebarSwitch);
      headerRight.appendChild(closeBtn);
      header.appendChild(h1);
      header.appendChild(headerRight);
      headerWrap.appendChild(header);

      root.addEventListener('scroll', () => {
        if ((root.scrollTop || 0) > 4) setAttrIfChanged(headerWrap, 'data-scrolled', '1');
        else removeAttrIfPresent(headerWrap, 'data-scrolled');
      });

      // 2. Centered Content Column (max-width 760px)
      const content = doc.createElement('div');
      content.className = 'ag-cmp-page-content';

      // --- Overview View ---
      const overviewView = doc.createElement('div');
      overviewView.className = 'ag-cmp-page-stack';

      // Filter & Metadata Block
      const filterBlock = doc.createElement('div');
      filterBlock.className = 'ag-cmp-filter-block';
      const filterRow = doc.createElement('div');
      filterRow.className = 'ag-cmp-filter-row';

      const searchPill = doc.createElement('div');
      searchPill.className = 'ag-cmp-search-pill';
      searchPill.appendChild(
        svgPaths(doc, ['M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z', 'M20 20l-4.35-4.35'], {
          width: 14,
          height: 14,
          strokeWidth: '1.85',
        }),
      );
      const searchInput = doc.createElement('input');
      searchInput.type = 'text';
      searchInput.className = 'ag-cmp-search-input';
      searchInput.setAttribute('data-testid', 'ag-cmp-page-search');
      const clearSearchBtn = doc.createElement('button');
      clearSearchBtn.type = 'button';
      clearSearchBtn.className = 'ag-cmp-search-clear';
      clearSearchBtn.hidden = true;
      clearSearchBtn.appendChild(svgIcon(doc, 'M18 6L6 18M6 6l12 12', { width: 12, height: 12, strokeWidth: '2' }));
      clearSearchBtn.addEventListener('click', () => {
        searchQuery = '';
        searchInput.value = '';
        clearSearchBtn.hidden = true;
        renderPageList();
        searchInput.focus?.();
      });
      searchInput.addEventListener('input', () => {
        searchQuery = searchInput.value;
        clearSearchBtn.hidden = !searchQuery;
        renderPageList();
      });
      searchPill.appendChild(searchInput);
      searchPill.appendChild(clearSearchBtn);

      const scopePill = doc.createElement('label');
      scopePill.className = 'ag-cmp-select-pill';
      const scopeText = doc.createElement('span');
      scopeText.className = 'ag-cmp-select-pill-text';
      const scopeChev = svgIcon(doc, 'M6 9l6 6 6-6', { width: 14, height: 14, strokeWidth: '1.9' });
      const scopeSelect = doc.createElement('select');
      scopeSelect.className = 'ag-cmp-select-native';
      scopeSelect.setAttribute('data-testid', 'ag-cmp-page-scope');
      scopeSelect.addEventListener('change', () => {
        sourceFilter = scopeSelect.value || 'all';
        renderPageControls(getText());
        renderPageList();
      });
      scopePill.appendChild(scopeText);
      scopePill.appendChild(scopeChev);
      scopePill.appendChild(scopeSelect);

      filterRow.appendChild(searchPill);
      filterRow.appendChild(scopePill);
      filterBlock.appendChild(filterRow);
      overviewView.appendChild(filterBlock);

      // 3-Column Bento Metrics Grid
      const metricsRow = doc.createElement('div');
      metricsRow.className = 'ag-cmp-metrics';
      metricsRow.setAttribute('data-testid', 'ag-cmp-page-metrics');
      overviewView.appendChild(metricsRow);

      // Quick-Capture Bento Card (Persistent Inputs!)
      const composeCard = doc.createElement('form');
      composeCard.className = 'ag-cmp-bento-card ag-cmp-compose-card';
      const composeMain = doc.createElement('div');
      composeMain.className = 'ag-cmp-compose-row';

      const plusIconWrap = doc.createElement('span');
      plusIconWrap.className = 'ag-cmp-compose-plus';
      plusIconWrap.appendChild(svgIcon(doc, 'M12 5v14M5 12h14', { width: 15, height: 15, strokeWidth: '2' }));

      const composeInput = doc.createElement('input');
      composeInput.type = 'text';
      composeInput.className = 'ag-cmp-compose-input';
      composeInput.setAttribute('data-testid', 'ag-cmp-page-compose-input');

      const noteToggleBtn = doc.createElement('button');
      noteToggleBtn.type = 'button';
      noteToggleBtn.className = 'ag-cmp-pill-ghost';
      noteToggleBtn.setAttribute('aria-pressed', 'false');
      noteToggleBtn.addEventListener('click', () => {
        composeNoteOpen = !composeNoteOpen;
        noteToggleBtn.setAttribute('aria-pressed', composeNoteOpen ? 'true' : 'false');
        composeNoteEl.hidden = !composeNoteOpen;
        if (composeNoteOpen) composeNoteEl.focus?.();
      });

      const composeSubmitBtn = doc.createElement('button');
      composeSubmitBtn.type = 'submit';
      composeSubmitBtn.className = 'ag-cmp-btn-pill-primary';

      composeMain.appendChild(plusIconWrap);
      composeMain.appendChild(composeInput);
      composeMain.appendChild(noteToggleBtn);
      composeMain.appendChild(composeSubmitBtn);
      composeCard.appendChild(composeMain);

      const composeNoteEl = doc.createElement('textarea');
      composeNoteEl.className = 'ag-cmp-compose-note';
      composeNoteEl.rows = 2;
      composeNoteEl.hidden = true;
      composeNoteEl.setAttribute('data-testid', 'ag-cmp-page-compose-note');
      composeCard.appendChild(composeNoteEl);

      const composeFoot = doc.createElement('div');
      composeFoot.className = 'ag-cmp-compose-foot';
      composeFoot.hidden = true;
      const composeLinkBtn = doc.createElement('button');
      composeLinkBtn.type = 'button';
      composeLinkBtn.className = 'ag-cmp-link-pill';
      composeLinkBtn.addEventListener('click', () => {
        composeLinkActive = !composeLinkActive;
        renderComposeLinkChip(getText());
      });
      composeFoot.appendChild(composeLinkBtn);
      composeCard.appendChild(composeFoot);

      composeInput.addEventListener('compositionstart', () => {
        isComposingInput = true;
      });
      composeInput.addEventListener('compositionend', () => {
        isComposingInput = false;
      });
      composeNoteEl.addEventListener('keydown', (ev) => {
        if ((ev.metaKey || ev.ctrlKey) && ev.key === 'Enter') {
          ev.preventDefault();
          void submitCompose();
        }
      });

      async function submitCompose() {
        const val = composeInput.value.trim();
        if (!val) return;
        const note = composeNoteOpen ? composeNoteEl.value.trim() : '';
        composeInput.value = '';
        composeNoteEl.value = '';
        composeNoteOpen = false;
        composeNoteEl.hidden = true;
        noteToggleBtn.setAttribute('aria-pressed', 'false');
        const ctxOverride =
          composeLinkActive && capturedContext.conversationId
            ? capturedContext
            : { conversationId: '', conversationTitle: '' };
        await addItem(val, { note, source: 'manual', contextOverride: ctxOverride });
      }

      composeCard.addEventListener('submit', (ev) => {
        ev.preventDefault();
        if (isComposingInput) return;
        void submitCompose();
      });
      overviewView.appendChild(composeCard);

      // Follow-up List Bento Card
      const listCard = doc.createElement('section');
      listCard.className = 'ag-cmp-bento-card ag-cmp-list-card';
      listCard.setAttribute('data-testid', 'ag-cmp-page-list-card');

      const listHead = doc.createElement('div');
      listHead.className = 'ag-cmp-card-head';
      const listTitleWrap = doc.createElement('div');
      listTitleWrap.className = 'ag-cmp-card-title-wrap';
      const listTitle = doc.createElement('h2');
      const listCount = doc.createElement('span');
      listCount.className = 'ag-cmp-card-count';
      listTitleWrap.appendChild(listTitle);
      listTitleWrap.appendChild(listCount);

      const segControl = doc.createElement('div');
      segControl.className = 'ag-cmp-seg-control';
      segControl.setAttribute('role', 'group');

      const listBody = doc.createElement('div');
      listBody.className = 'ag-cmp-list-body';

      const listFoot = doc.createElement('div');
      listFoot.className = 'ag-cmp-card-foot';
      listFoot.hidden = true;

      listHead.appendChild(listTitleWrap);
      listHead.appendChild(segControl);
      listCard.appendChild(listHead);
      listCard.appendChild(listBody);
      listCard.appendChild(listFoot);
      overviewView.appendChild(listCard);

      // 14-Day Activity Bento Card
      const activityCard = doc.createElement('section');
      activityCard.className = 'ag-cmp-bento-card ag-cmp-activity-card';
      activityCard.setAttribute('data-testid', 'ag-cmp-page-activity');
      overviewView.appendChild(activityCard);

      // --- Project Memory View (P2) ---
      const memoryView = doc.createElement('div');
      memoryView.className = 'ag-cmp-page-stack';
      memoryView.setAttribute('data-testid', 'ag-cmp-page-memory');
      memoryView.hidden = true;

      content.appendChild(overviewView);
      content.appendChild(memoryView);
      root.appendChild(headerWrap);
      root.appendChild(content);
      doc.body.appendChild(root);

      pageEl = root;
      pageRefs = {
        headerWrap,
        h1,
        tabOverviewBtn,
        tabMemoryBtn,
        sidebarSwitch,
        closeBtn,
        overviewView,
        memoryView,
        searchInput,
        clearSearchBtn,
        scopeText,
        scopeSelect,
        metricsRow,
        composeInput,
        noteToggleBtn,
        composeSubmitBtn,
        composeNoteEl,
        composeFoot,
        composeLinkBtn,
        listTitle,
        listCount,
        segControl,
        listBody,
        listFoot,
        activityCard,
      };
      return root;
    }

    function openPage() {
      if (!getEnabled()) return;
      if (!ensurePageDom()) return;
      capturedContext = activeConversationContext();
      composeLinkActive = Boolean(capturedContext.conversationId);
      editingItemId = '';
      pageOpen = true;
      pageEl.hidden = false;
      positionPage();
      renderPage();
      renderNavEntry();
    }

    function closePage() {
      if (!pageOpen && !pageEl) return;
      pageOpen = false;
      editingItemId = '';
      if (pageEl) pageEl.hidden = true;
      renderNavEntry();
    }

    function renderComposeLinkChip(txt) {
      if (!pageRefs) return;
      if (!capturedContext.conversationId) {
        pageRefs.composeFoot.hidden = true;
        return;
      }
      pageRefs.composeFoot.hidden = false;
      const btn = pageRefs.composeLinkBtn;
      btn.setAttribute('data-linked', composeLinkActive ? '1' : '0');
      if (composeLinkActive) {
        btn.setAttribute('title', txt.followupUnlinkChatTitle || 'Save without linking active chat');
        btn.textContent = `${txt.followupLinkedChat || 'Links to active chat'}: ${capturedContext.conversationTitle || capturedContext.conversationId.slice(0, 8)} ×`;
      } else {
        btn.setAttribute('title', txt.followupRelinkChatTitle || 'Link active chat');
        btn.textContent = `${txt.followupStandaloneChip || 'Standalone'} · + ${capturedContext.conversationTitle || capturedContext.conversationId.slice(0, 8)}`;
      }
    }

    function renderPageControls(txt) {
      if (!pageRefs) return;
      const lang = getLang();
      pageRefs.h1.textContent = txt.followupPageTitle || txt.followupNavTitle || 'Follow up';
      pageRefs.tabOverviewBtn.textContent = txt.followupTabOverview || 'Overview';
      pageRefs.tabMemoryBtn.textContent = txt.followupTabMemory || 'Project Memory';
      if (pageTab === 'overview') {
        setAttrIfChanged(pageRefs.tabOverviewBtn, 'aria-current', 'page');
        removeAttrIfPresent(pageRefs.tabMemoryBtn, 'aria-current');
      } else {
        setAttrIfChanged(pageRefs.tabMemoryBtn, 'aria-current', 'page');
        removeAttrIfPresent(pageRefs.tabOverviewBtn, 'aria-current');
      }
      pageRefs.sidebarSwitch.textContent = txt.followupSidebarWidget || 'Sidebar preview';
      setAttrIfChanged(pageRefs.sidebarSwitch, 'aria-checked', String(showSidebarWidget));
      pageRefs.closeBtn.setAttribute('title', txt.followupCloseTitle || 'Close');
      pageRefs.searchInput.placeholder = txt.followupSearchPlaceholder || 'Search follow-ups…';
      pageRefs.composeInput.placeholder = txt.followupComposePlaceholder || txt.followupPlaceholder || 'Add follow-up…';
      pageRefs.noteToggleBtn.textContent = `+ ${txt.followupNoteToggle || 'Note'}`;
      pageRefs.composeNoteEl.placeholder = txt.followupNotePlaceholder || 'Optional note…';
      pageRefs.composeSubmitBtn.textContent = txt.followupAddBtn || 'Add';
      pageRefs.listTitle.textContent = txt.followupListTitle || 'Follow-up Items';

      const scopeOptions = [
        ['all', txt.followupScopeAll || 'All sources'],
        ['agent', txt.followupScopeAgent || 'AI summarized'],
        ['current_chat', txt.followupScopeCurrentChat || 'Current chat'],
        ['manual', txt.followupScopeManual || 'Manual only'],
        ['rule', txt.followupScopeRule || 'Auto-captured'],
      ];
      if (lang !== lastPageLang || !pageRefs.scopeSelect.children?.length) {
        lastPageLang = lang;
        pageRefs.scopeSelect.textContent = '';
        for (const [val, label] of scopeOptions) {
          const opt = doc.createElement('option');
          opt.value = val;
          opt.textContent = label;
          pageRefs.scopeSelect.appendChild(opt);
        }
      }
      pageRefs.scopeSelect.value = sourceFilter;
      const matchedOpt = scopeOptions.find(([v]) => v === sourceFilter) || scopeOptions[0];
      pageRefs.scopeText.textContent = matchedOpt[1];
      renderComposeLinkChip(txt);
    }

    function renderPageMetrics(analytics, txt) {
      const container = pageRefs?.metricsRow;
      if (!container) return;
      container.textContent = '';

      const openDots = [
        { color: 'agent', label: `${analytics.agentOpenCount} ${txt.followupSourceAgent || 'AI Summary'}` },
        { color: 'primary', label: `${analytics.manualOpenCount} ${txt.followupSourceManual || 'Manual'}` },
      ];
      if (analytics.ruleOpenCount > 0) {
        openDots.push({ color: 'rule', label: `${analytics.ruleOpenCount} ${txt.followupSourceRule || 'Prefix'}` });
      }

      const cards = [
        {
          label: txt.followupKpiOpen || 'Open',
          value: String(analytics.openCount),
          iconPaths: [
            'M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2',
            'M9 3h6a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z',
          ],
          dots: openDots,
          values: analytics.dailyBuckets.map((b) => b.created),
          tone: 'primary',
        },
        {
          label: txt.followupKpiDone || 'Completed',
          value: String(analytics.doneCount),
          iconPaths: ['M22 11.08V12a10 10 0 1 1-5.93-9.14', 'M22 4L12 14.01l-3-3'],
          metaLines: [`${txt.followupKpiCompletionRate || 'Rate'} ${analytics.completionRate}%`],
          values: analytics.dailyBuckets.map((b) => b.completed),
          tone: 'success',
        },
        {
          label: txt.followupKpiChats || 'Linked Chats',
          value: String(analytics.linkedConversationCount),
          iconPaths: ['M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z'],
          metaLines: [
            capturedContext.conversationId
              ? typeof txt.followupKpiActiveChat === 'function'
                ? txt.followupKpiActiveChat(analytics.activeChatOpenCount)
                : `${analytics.activeChatOpenCount} in chat`
              : typeof txt.followupKpiStandalone === 'function'
                ? txt.followupKpiStandalone(analytics.standaloneCount)
                : `${analytics.standaloneCount} standalone`,
          ],
          values: analytics.dailyBuckets.map((b) => b.activeDelta),
          tone: 'neutral',
        },
      ];

      for (const spec of cards) {
        const card = doc.createElement('div');
        card.className = 'ag-cmp-bento-card ag-cmp-kpi-card';

        const top = doc.createElement('div');
        top.className = 'ag-cmp-kpi-top';
        const lbl = doc.createElement('span');
        lbl.className = 'ag-cmp-kpi-lbl';
        lbl.textContent = spec.label;
        top.appendChild(lbl);
        top.appendChild(svgPaths(doc, spec.iconPaths, { width: 15, height: 15, strokeWidth: '1.75' }));

        const val = doc.createElement('div');
        val.className = 'ag-cmp-kpi-val';
        val.textContent = spec.value;

        const sub = doc.createElement('div');
        sub.className = 'ag-cmp-kpi-sub';
        if (spec.dots) {
          const dotsRow = doc.createElement('div');
          dotsRow.className = 'ag-cmp-kpi-dots';
          for (const d of spec.dots) {
            const pill = doc.createElement('span');
            pill.className = 'ag-cmp-kpi-dot-item';
            const dot = doc.createElement('span');
            dot.className = 'ag-cmp-dot';
            dot.setAttribute('data-tone', d.color);
            const textNode = doc.createElement('span');
            textNode.textContent = d.label;
            pill.appendChild(dot);
            pill.appendChild(textNode);
            dotsRow.appendChild(pill);
          }
          sub.appendChild(dotsRow);
        } else if (spec.metaLines) {
          for (const line of spec.metaLines) {
            const p = doc.createElement('div');
            p.className = 'ag-cmp-kpi-line';
            p.textContent = line;
            sub.appendChild(p);
          }
        }

        card.appendChild(top);
        card.appendChild(val);
        card.appendChild(sub);
        card.appendChild(buildSparklineSvg(doc, spec.values, { tone: spec.tone }));
        container.appendChild(card);
      }
    }

    function renderPageList() {
      if (!pageRefs) return;
      const txt = getText();
      const nowMs = Date.now();
      const openCount = fuState.items.filter((it) => it.status !== 'done').length;
      const doneCount = fuState.items.length - openCount;

      const visible = filterFollowupItems(fuState.items, {
        statusFilter: pageFilter,
        sourceFilter,
        searchQuery,
        activeConversationId: capturedContext.conversationId,
      });

      pageRefs.listCount.textContent = String(visible.length);

      // Segmented status control
      pageRefs.segControl.textContent = '';
      for (const [key, label] of [
        ['open', `${txt.followupFilterOpen || 'Open'} (${openCount})`],
        ['done', `${txt.followupFilterDone || 'Done'} (${doneCount})`],
        ['all', `${txt.followupFilterAll || 'All'} (${fuState.items.length})`],
      ]) {
        const seg = doc.createElement('button');
        seg.type = 'button';
        seg.className = 'ag-cmp-seg-item';
        seg.textContent = label;
        seg.setAttribute('aria-pressed', pageFilter === key ? 'true' : 'false');
        seg.addEventListener('click', () => {
          pageFilter = key;
          editingItemId = '';
          renderPageList();
        });
        pageRefs.segControl.appendChild(seg);
      }

      // Rows or empty state
      const body = pageRefs.listBody;
      body.textContent = '';

      if (visible.length === 0) {
        const empty = doc.createElement('div');
        empty.className = 'ag-cmp-empty-state';
        empty.appendChild(
          svgPaths(
            doc,
            ['M22 11.08V12a10 10 0 1 1-5.93-9.14', 'M22 4L12 14.01l-3-3'],
            { width: 22, height: 22, strokeWidth: '1.6' },
          ),
        );
        const h = doc.createElement('div');
        h.className = 'ag-cmp-empty-title';
        if (fuState.items.length === 0) {
          h.textContent = txt.followupEmpty || 'No follow-ups';
        } else if (pageFilter === 'open' && sourceFilter === 'all' && !searchQuery.trim()) {
          h.textContent = txt.followupEmptyOpen || 'All done';
        } else {
          h.textContent = txt.followupEmptyFiltered || 'No matches';
        }
        empty.appendChild(h);
        body.appendChild(empty);
      } else {
        for (const item of visible) {
          if (editingItemId === item.id) {
            const editRow = doc.createElement('form');
            editRow.className = 'ag-cmp-item-row ag-cmp-item-edit';

            const titleInput = doc.createElement('input');
            titleInput.type = 'text';
            titleInput.className = 'ag-cmp-edit-input';
            titleInput.value = item.title;

            const noteInput = doc.createElement('textarea');
            noteInput.className = 'ag-cmp-edit-textarea';
            noteInput.rows = 2;
            noteInput.value = item.note || '';
            noteInput.placeholder = txt.followupNotePlaceholder || 'Optional note…';

            const editActs = doc.createElement('div');
            editActs.className = 'ag-cmp-edit-acts';

            const cancelBtn = doc.createElement('button');
            cancelBtn.type = 'button';
            cancelBtn.className = 'ag-cmp-btn';
            cancelBtn.textContent = txt.cancelBtn || 'Cancel';
            cancelBtn.addEventListener('click', () => {
              editingItemId = '';
              renderPageList();
            });

            const saveBtn = doc.createElement('button');
            saveBtn.type = 'submit';
            saveBtn.className = 'ag-cmp-btn-pill-primary';
            saveBtn.textContent = txt.followupSaveBtn || 'Save';

            let editComposing = false;
            titleInput.addEventListener('compositionstart', () => {
              editComposing = true;
            });
            titleInput.addEventListener('compositionend', () => {
              editComposing = false;
            });
            editRow.addEventListener('submit', async (ev) => {
              ev.preventDefault();
              if (editComposing) return;
              const nextTitle = titleInput.value.trim();
              if (!nextTitle) return;
              const res = await rpcCall('followup.update', {
                id: item.id,
                title: nextTitle,
                note: noteInput.value.trim(),
              });
              editingItemId = '';
              if (res?.followups) applyFollowupsState(res.followups);
              else renderPageList();
            });

            editActs.appendChild(cancelBtn);
            editActs.appendChild(saveBtn);
            editRow.appendChild(titleInput);
            editRow.appendChild(noteInput);
            editRow.appendChild(editActs);
            body.appendChild(editRow);
            setTimeout(() => titleInput.focus?.(), 10);
            continue;
          }

          const row = doc.createElement('div');
          row.className = 'ag-cmp-item-row';
          row.setAttribute('data-done', item.status === 'done' ? '1' : '0');

          const chk = doc.createElement('button');
          chk.type = 'button';
          chk.className = 'ag-cmp-circle-check';
          chk.setAttribute('data-checked', item.status === 'done' ? '1' : '0');
          if (item.status === 'done') {
            chk.appendChild(svgIcon(doc, 'M5 12l5 5L19 7', { width: 10, height: 10, strokeWidth: '2.3' }));
          }
          chk.addEventListener('click', async () => {
            const res = await rpcCall('followup.toggle', { id: item.id });
            if (res?.followups) applyFollowupsState(res.followups);
          });

          const main = doc.createElement('div');
          main.className = 'ag-cmp-item-main';

          const titleEl = doc.createElement('div');
          titleEl.className = 'ag-cmp-item-title';
          titleEl.textContent = item.title;
          main.appendChild(titleEl);

          if (item.note) {
            const noteEl = doc.createElement('div');
            noteEl.className = 'ag-cmp-item-note';
            noteEl.textContent = item.note;
            main.appendChild(noteEl);
          }

          const meta = doc.createElement('div');
          meta.className = 'ag-cmp-item-meta';

          const srcTag = doc.createElement('span');
          srcTag.className = 'ag-cmp-item-src';
          const srcDot = doc.createElement('span');
          srcDot.className = 'ag-cmp-dot';
          const dotTone = item.source === 'agent' ? 'agent' : item.source === 'rule' ? 'rule' : 'primary';
          srcDot.setAttribute('data-tone', dotTone);
          const srcText = doc.createElement('span');
          srcText.textContent =
            item.source === 'agent'
              ? txt.followupSourceAgent || 'AI Summary'
              : item.source === 'rule'
                ? txt.followupSourceRule || 'Prefix'
                : txt.followupSourceManual || 'Manual';
          srcTag.appendChild(srcDot);
          srcTag.appendChild(srcText);
          meta.appendChild(srcTag);

          const ts = item.status === 'done' ? item.completedAtMs || item.updatedAtMs : item.createdAtMs;
          const rel = formatRelativeTime(ts, nowMs, txt);
          if (rel) {
            const sep = doc.createElement('span');
            sep.className = 'ag-cmp-meta-sep';
            sep.textContent = '·';
            const timeEl = doc.createElement('span');
            timeEl.className = 'ag-cmp-item-time';
            timeEl.textContent = rel;
            try {
              timeEl.setAttribute('title', new Date(ts).toLocaleString(getLang(), { hour12: false }));
            } catch {}
            meta.appendChild(sep);
            meta.appendChild(timeEl);
          }

          if (item.conversationId) {
            const convBtn = doc.createElement('button');
            convBtn.type = 'button';
            convBtn.className = 'ag-cmp-chat-chip';
            convBtn.appendChild(
              svgIcon(doc, 'M7 17L17 7M9 7h8v8', { width: 11, height: 11, strokeWidth: '1.9' }),
            );
            const convSpan = doc.createElement('span');
            convSpan.textContent =
              item.conversationTitle || `${txt.followupJumpBtn || 'Open'} · ${item.conversationId.slice(0, 8)}`;
            convBtn.appendChild(convSpan);
            convBtn.addEventListener('click', async () => {
              closePage();
              await navigateToConversation(item.conversationId);
            });
            meta.appendChild(convBtn);
          }

          main.appendChild(meta);

          const acts = doc.createElement('div');
          acts.className = 'ag-cmp-item-acts';

          const contBtn = doc.createElement('button');
          contBtn.type = 'button';
          contBtn.className = 'ag-cmp-continue-pill';
          contBtn.setAttribute('title', txt.followupContinueTitle || 'Continue in composer');
          const contText = doc.createElement('span');
          contText.textContent = txt.followupContinueBtn || 'Continue';
          contBtn.appendChild(contText);
          contBtn.appendChild(svgIcon(doc, 'M5 12h14M13 6l6 6-6 6', { width: 12, height: 12, strokeWidth: '1.9' }));
          contBtn.addEventListener('click', () => {
            closePage();
            insertIntoComposer(buildContinuePrompt(item, txt));
          });

          const editBtn = doc.createElement('button');
          editBtn.type = 'button';
          editBtn.className = 'ag-cmp-row-icon-btn';
          editBtn.setAttribute('title', txt.followupEditTitle || 'Edit');
          editBtn.appendChild(
            svgIcon(
              doc,
              'M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z',
              { width: 13, height: 13, strokeWidth: '1.8' },
            ),
          );
          editBtn.addEventListener('click', () => {
            editingItemId = item.id;
            renderPageList();
          });

          const delBtn = doc.createElement('button');
          delBtn.type = 'button';
          delBtn.className = 'ag-cmp-row-icon-btn';
          delBtn.setAttribute('data-kind', 'delete');
          delBtn.setAttribute('title', txt.followupDeleteTitle || 'Delete');
          delBtn.appendChild(svgIcon(doc, 'M18 6L6 18M6 6l12 12', { width: 13, height: 13, strokeWidth: '1.9' }));
          delBtn.addEventListener('click', async () => {
            const res = await rpcCall('followup.delete', { id: item.id });
            if (res?.followups) applyFollowupsState(res.followups);
          });

          acts.appendChild(contBtn);
          acts.appendChild(editBtn);
          acts.appendChild(delBtn);

          row.appendChild(chk);
          row.appendChild(main);
          row.appendChild(acts);
          body.appendChild(row);
        }
      }

      // Footer
      const foot = pageRefs.listFoot;
      foot.textContent = '';
      if (doneCount > 0) {
        foot.hidden = false;
        const clrBtn = doc.createElement('button');
        clrBtn.type = 'button';
        clrBtn.className = 'ag-cmp-btn';
        clrBtn.textContent = `${txt.followupClearDone || 'Clear done'} (${doneCount})`;
        clrBtn.addEventListener('click', async () => {
          const res = await rpcCall('followup.clearDone', {});
          if (res?.followups) applyFollowupsState(res.followups);
        });
        foot.appendChild(clrBtn);
      } else {
        foot.hidden = true;
      }
    }

    function renderPageActivity(analytics, txt) {
      const card = pageRefs?.activityCard;
      if (!card) return;
      card.textContent = '';

      const head = doc.createElement('div');
      head.className = 'ag-cmp-card-head';
      const title = doc.createElement('h2');
      title.textContent = txt.followupActivityTitle || '14-Day Activity';
      const summary = doc.createElement('span');
      summary.className = 'ag-cmp-activity-summary';
      summary.textContent =
        typeof txt.followupActivitySummary === 'function'
          ? txt.followupActivitySummary(analytics.created14d, analytics.completed14d)
          : `${analytics.created14d} added · ${analytics.completed14d} done`;
      head.appendChild(title);
      head.appendChild(summary);
      card.appendChild(head);

      const body = doc.createElement('div');
      body.className = 'ag-cmp-activity-body';
      const buckets = analytics.dailyBuckets || [];
      const maxCreated = Math.max(1, ...buckets.map((b) => b.created));
      const maxCompleted = Math.max(1, ...buckets.map((b) => b.completed));

      for (const spec of [
        {
          kind: 'created',
          label: txt.followupActivityCreated || 'Added',
          max: maxCreated,
          pick: (b) => b.created,
        },
        {
          kind: 'completed',
          label: txt.followupActivityCompleted || 'Done',
          max: maxCompleted,
          pick: (b) => b.completed,
        },
      ]) {
        const row = doc.createElement('div');
        row.className = 'ag-cmp-activity-row';
        const lbl = doc.createElement('span');
        lbl.className = 'ag-cmp-activity-lbl';
        lbl.textContent = spec.label;

        const rail = doc.createElement('div');
        rail.className = 'ag-cmp-activity-rail';
        for (const b of buckets) {
          const val = spec.pick(b);
          const tile = doc.createElement('span');
          tile.className = 'ag-cmp-activity-tile';
          tile.setAttribute('data-kind', spec.kind);
          tile.setAttribute('data-level', tileIntensity(val, spec.max));
          tile.setAttribute('title', `${b.shortLabel} · ${spec.label} ${val}`);
          rail.appendChild(tile);
        }

        row.appendChild(lbl);
        row.appendChild(rail);
        body.appendChild(row);
      }

      if (buckets.length > 0) {
        const axis = doc.createElement('div');
        axis.className = 'ag-cmp-activity-axis';
        const firstLbl = doc.createElement('span');
        firstLbl.textContent = buckets[0].shortLabel;
        const midLbl = doc.createElement('span');
        midLbl.textContent = buckets[Math.floor((buckets.length - 1) / 2)].shortLabel;
        const endLbl = doc.createElement('span');
        endLbl.textContent = txt.followupActivityToday || 'Today';
        axis.appendChild(firstLbl);
        axis.appendChild(midLbl);
        axis.appendChild(endLbl);
        body.appendChild(axis);
      }
      card.appendChild(body);
    }

    function renderMemoryTab(txt) {
      const container = pageRefs?.memoryView;
      if (!container) return;
      if (pageRefs.memoryEditor) {
        pageRefs.memoryEditor.localize(txt);
        return;
      }

      const card = doc.createElement('section');
      card.className = 'ag-cmp-bento-card ag-cmp-memory-card';

      const form = doc.createElement('form');
      form.className = 'ag-cmp-memory-actions';
      const directory = doc.createElement('input');
      directory.className = 'ag-cmp-edit-input';
      directory.setAttribute('list', 'ag-cmp-memory-directories');
      directory.setAttribute('data-testid', 'ag-cmp-memory-directory');
      const choices = doc.createElement('datalist');
      choices.id = 'ag-cmp-memory-directories';
      const open = doc.createElement('button');
      open.className = 'ag-cmp-btn';
      open.type = 'submit';
      form.appendChild(directory);
      form.appendChild(choices);
      form.appendChild(open);

      const summary = doc.createElement('textarea');
      summary.className = 'ag-cmp-edit-textarea ag-cmp-memory-summary';
      summary.setAttribute('data-testid', 'ag-cmp-memory-summary');
      const actions = doc.createElement('div');
      actions.className = 'ag-cmp-memory-actions';
      const status = doc.createElement('span');
      status.setAttribute('role', 'status');
      const save = doc.createElement('button');
      save.className = 'ag-cmp-btn-pill-primary';
      save.type = 'button';
      save.setAttribute('data-testid', 'ag-cmp-memory-save');
      actions.appendChild(status);
      actions.appendChild(save);
      card.appendChild(form);
      card.appendChild(summary);
      card.appendChild(actions);
      container.appendChild(card);

      let current = null;
      let busy = false;
      let message = '';

      function update() {
        const labels = getText();
        const path = directory.value.trim();
        const selected = current && path === current.path;
        directory.disabled = busy;
        open.disabled = busy || !path;
        summary.disabled = busy || !selected;
        save.disabled = summary.disabled || summary.value.trim() === current.summary;
        status.textContent = message ? labels[message] : '';
      }

      async function request(method, path) {
        if (busy || !path) return;
        busy = true;
        message = '';
        update();
        try {
          const res = await rpcCall(method, { path, ...(method === 'memory.save' ? { summary: summary.value } : {}) });
          if (res?.memory) {
            current = res.memory;
            directory.value = current.path;
            summary.value = current.summary;
            if (method === 'memory.save') message = 'memorySaved';
          } else if (res?.error === 'memory.invalidDirectory') {
            message = 'memoryInvalidDirectory';
          } else if (res?.error === 'memory.overLimit') {
            message = 'memoryOverLimit';
          } else {
            message = 'memoryUnavailable';
          }
        } finally {
          busy = false;
          update();
        }
      }

      form.addEventListener('submit', (ev) => {
        ev.preventDefault();
        return request('memory.get', directory.value.trim());
      });
      directory.addEventListener('input', () => {
        message = '';
        update();
      });
      summary.addEventListener('input', () => {
        message = '';
        update();
      });
      save.addEventListener('click', () => {
        if (!save.disabled) return request('memory.save', current.path);
      });

      function localize(labels) {
        directory.placeholder = labels.memoryDirectory;
        directory.setAttribute('aria-label', labels.memoryDirectory);
        open.textContent = labels.memoryOpen;
        summary.placeholder = labels.memorySummary;
        summary.setAttribute('aria-label', labels.memorySummary);
        save.textContent = labels.followupSaveBtn;
      }
      pageRefs.memoryEditor = { localize };
      localize(txt);
      update();
      void rpcCall('memory.projects', {}).then((res) => {
        for (const project of res?.projects || []) {
          const option = doc.createElement('option');
          option.value = project.path;
          option.textContent = project.name;
          choices.appendChild(option);
        }
      });
    }

    function renderPage() {
      if (!pageEl || !pageOpen || !pageRefs) return;
      const txt = getText();
      renderPageControls(txt);

      const showOverview = pageTab === 'overview';
      pageRefs.overviewView.hidden = !showOverview;
      pageRefs.memoryView.hidden = showOverview;

      if (!showOverview) {
        renderMemoryTab(txt);
        return;
      }

      const analytics = computeFollowupAnalytics(fuState.items, {
        nowMs: Date.now(),
        activeConversationId: capturedContext.conversationId,
        days: 14,
      });

      renderPageMetrics(analytics, txt);
      renderPageList();
      renderPageActivity(analytics, txt);
    }

    // --- Mount #2: Preserved Inline Collapsible Sidebar Widget ---
    function ensureWidgetDom() {
      if (!doc || rootEl?.isConnected) return rootEl;
      const wrap = doc.createElement('section');
      wrap.className = 'ag-cmp-fu-root';
      wrap.setAttribute('data-testid', WIDGET_TESTID);
      markNoTr(wrap);

      const head = doc.createElement('div');
      head.className = 'ag-cmp-fu-head';

      const toggle = doc.createElement('button');
      toggle.type = 'button';
      toggle.className = 'ag-cmp-fu-toggle';
      toggle.setAttribute('data-testid', 'ag-cmp-fu-toggle');

      const chev = svgIcon(doc, 'M9 6l6 6-6 6', { width: 12, height: 12, strokeWidth: '2' });
      chev.setAttribute('class', 'ag-cmp-fu-chev');

      const titleSpan = doc.createElement('span');
      const countSpan = doc.createElement('span');
      countSpan.className = 'ag-cmp-fu-count';

      toggle.appendChild(chev);
      toggle.appendChild(titleSpan);
      toggle.appendChild(countSpan);
      toggle.addEventListener('click', async () => {
        fuState.collapsed = !fuState.collapsed;
        if (fuState.collapsed) addOpen = false;
        renderWidget();
        const res = await rpcCall('followup.setUi', { collapsed: fuState.collapsed });
        if (res?.followups) applyFollowupsState(res.followups);
      });

      const actions = doc.createElement('div');
      actions.className = 'ag-cmp-fu-head-actions';
      const addBtn = doc.createElement('button');
      addBtn.type = 'button';
      addBtn.className = 'ag-cmp-fu-icon-btn';
      addBtn.setAttribute('data-testid', 'ag-cmp-fu-add-btn');
      addBtn.appendChild(svgIcon(doc, 'M12 5v14M5 12h14', { width: 12, height: 12, strokeWidth: '2' }));
      addBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (fuState.collapsed) fuState.collapsed = false;
        addOpen = !addOpen;
        renderWidget();
        if (addOpen) setTimeout(() => addInputEl?.focus?.(), 20);
      });
      actions.appendChild(addBtn);

      head.appendChild(toggle);
      head.appendChild(actions);

      const addRow = doc.createElement('div');
      addRow.className = 'ag-cmp-fu-add-row';
      addRow.hidden = true;
      const input = doc.createElement('input');
      input.type = 'text';
      input.className = 'ag-cmp-fu-input';
      input.setAttribute('data-testid', 'ag-cmp-fu-input');
      let sidebarComposing = false;
      input.addEventListener('compositionstart', () => {
        sidebarComposing = true;
      });
      input.addEventListener('compositionend', () => {
        sidebarComposing = false;
      });
      input.addEventListener('keydown', async (ev) => {
        if (ev.key === 'Enter') {
          if (ev.isComposing || sidebarComposing) return;
          ev.preventDefault();
          const val = input.value.trim();
          if (!val) return;
          input.value = '';
          addOpen = false;
          renderWidget();
          await addItem(val, { source: 'manual' });
        } else if (ev.key === 'Escape') {
          ev.preventDefault();
          addOpen = false;
          input.value = '';
          renderWidget();
        }
      });
      addRow.appendChild(input);

      const list = doc.createElement('div');
      list.className = 'ag-cmp-fu-list';

      const foot = doc.createElement('div');
      foot.className = 'ag-cmp-fu-foot';

      wrap.appendChild(head);
      wrap.appendChild(addRow);
      wrap.appendChild(list);
      wrap.appendChild(foot);

      rootEl = wrap;
      toggleEl = toggle;
      titleTextEl = titleSpan;
      countEl = countSpan;
      addBtnEl = addBtn;
      addRowEl = addRow;
      addInputEl = input;
      listEl = list;
      footEl = foot;
      lastWidgetSig = '';
      return wrap;
    }

    function renderWidget() {
      if (!rootEl) return;
      const hidden = !showSidebarWidget;
      if (rootEl.hidden !== hidden) rootEl.hidden = hidden;
      if (hidden) return;
      const lang = getLang();
      const sig = [
        lang,
        fuState.collapsed ? '1' : '0',
        fuState.showCompleted ? '1' : '0',
        addOpen ? '1' : '0',
        fuState.items.map((it) => `${it.id}:${it.status}:${it.updatedAtMs}`).join(','),
      ].join('|');
      if (sig === lastWidgetSig && listEl?.childElementCount > 0) return;
      lastWidgetSig = sig;

      const txt = getText();
      const openItems = fuState.items.filter((it) => it.status !== 'done');
      const doneItems = fuState.items.filter((it) => it.status === 'done');

      titleTextEl.textContent = txt.followupTitle || 'Follow-up';
      countEl.textContent = openItems.length > 0 ? String(openItems.length) : '';
      toggleEl.setAttribute('aria-expanded', fuState.collapsed ? 'false' : 'true');
      addBtnEl.setAttribute('title', txt.followupAddTitle || 'Add follow-up');
      addInputEl.placeholder = txt.followupPlaceholder || 'Add follow-up…';

      if (fuState.collapsed) {
        addRowEl.hidden = true;
        listEl.hidden = true;
        footEl.hidden = true;
        return;
      }

      addRowEl.hidden = !addOpen;
      listEl.hidden = false;
      listEl.textContent = '';

      const visibleItems = fuState.showCompleted ? [...openItems, ...doneItems] : openItems;
      if (visibleItems.length === 0) {
        const empty = doc.createElement('div');
        empty.className = 'ag-cmp-fu-empty';
        empty.textContent = txt.followupEmpty || 'No follow-ups yet';
        listEl.appendChild(empty);
      } else {
        for (const item of visibleItems) {
          const row = doc.createElement('div');
          row.className = 'ag-cmp-fu-item';
          row.setAttribute('data-done', item.status === 'done' ? '1' : '0');

          const chk = doc.createElement('button');
          chk.type = 'button';
          chk.className = 'ag-cmp-fu-check';
          chk.setAttribute('data-checked', item.status === 'done' ? '1' : '0');
          if (item.status === 'done') {
            chk.appendChild(svgIcon(doc, 'M5 12l5 5L19 7', { width: 9, height: 9, strokeWidth: '2.2' }));
          }
          chk.addEventListener('click', async (ev) => {
            ev.stopPropagation();
            const res = await rpcCall('followup.toggle', { id: item.id });
            if (res?.followups) applyFollowupsState(res.followups);
          });

          const body = doc.createElement('button');
          body.type = 'button';
          body.className = 'ag-cmp-fu-item-body';
          body.setAttribute('title', item.title);
          const titleEl = doc.createElement('span');
          titleEl.className = 'ag-cmp-fu-item-title';
          titleEl.textContent = item.title;
          body.appendChild(titleEl);
          body.addEventListener('click', (ev) => {
            ev.stopPropagation();
            if (pageOpen) closePage();
            if (item.conversationId) void navigateToConversation(item.conversationId);
          });

          const acts = doc.createElement('div');
          acts.className = 'ag-cmp-fu-item-acts';

          const contBtn = doc.createElement('button');
          contBtn.type = 'button';
          contBtn.className = 'ag-cmp-fu-act-btn';
          contBtn.setAttribute('data-kind', 'continue');
          contBtn.setAttribute('title', txt.followupContinueTitle || 'Continue in composer');
          contBtn.appendChild(svgIcon(doc, 'M5 12h14M13 5l7 7-7 7', { width: 11, height: 11, strokeWidth: '2' }));
          contBtn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            if (pageOpen) closePage();
            insertIntoComposer(buildContinuePrompt(item, txt));
          });

          const delBtn = doc.createElement('button');
          delBtn.type = 'button';
          delBtn.className = 'ag-cmp-fu-act-btn';
          delBtn.setAttribute('data-kind', 'delete');
          delBtn.setAttribute('title', txt.followupDeleteTitle || 'Delete');
          delBtn.appendChild(svgIcon(doc, 'M18 6L6 18M6 6l12 12', { width: 11, height: 11, strokeWidth: '2' }));
          delBtn.addEventListener('click', async (ev) => {
            ev.stopPropagation();
            const res = await rpcCall('followup.delete', { id: item.id });
            if (res?.followups) applyFollowupsState(res.followups);
          });

          acts.appendChild(contBtn);
          acts.appendChild(delBtn);

          row.appendChild(chk);
          row.appendChild(body);
          row.appendChild(acts);
          listEl.appendChild(row);
        }
      }

      footEl.textContent = '';
      if (doneItems.length > 0) {
        footEl.hidden = false;
        const toggleDoneBtn = doc.createElement('button');
        toggleDoneBtn.type = 'button';
        toggleDoneBtn.className = 'ag-cmp-fu-link-btn';
        toggleDoneBtn.textContent = fuState.showCompleted
          ? `${txt.followupHideDone || 'Hide done'} (${doneItems.length})`
          : `${txt.followupShowDone || 'Show done'} (${doneItems.length})`;
        toggleDoneBtn.addEventListener('click', async () => {
          fuState.showCompleted = !fuState.showCompleted;
          renderWidget();
          const res = await rpcCall('followup.setUi', { showCompleted: fuState.showCompleted });
          if (res?.followups) applyFollowupsState(res.followups);
        });
        footEl.appendChild(toggleDoneBtn);

        if (fuState.showCompleted) {
          const clearBtn = doc.createElement('button');
          clearBtn.type = 'button';
          clearBtn.className = 'ag-cmp-fu-link-btn';
          clearBtn.textContent = txt.followupClearDone || 'Clear done';
          clearBtn.addEventListener('click', async () => {
            const res = await rpcCall('followup.clearDone', {});
            if (res?.followups) applyFollowupsState(res.followups);
          });
          footEl.appendChild(clearBtn);
        }
      } else {
        footEl.hidden = true;
      }
    }

    function mountSidebarWidget() {
      if (!doc) return;
      const nav = doc.querySelector('[data-testid="sidebar-navigation-items"]');
      const settingsBtn = doc.querySelector('[data-testid="settings-button"]');
      const anchorParent = nav?.parentElement || settingsBtn?.parentElement?.parentElement || null;
      if (!anchorParent) return;

      const widget = ensureWidgetDom();
      if (!widget) return;
      cleanupStaleNodes(`[data-testid="${WIDGET_TESTID}"]`, widget);

      const runningGroup = doc.querySelector('[data-agy-powertools-root="sidebar-running-group"]');
      const runningInOuter = runningGroup && runningGroup.parentElement === anchorParent ? runningGroup : null;
      const anchor = runningInOuter && (!nav || isAfterInParent(anchorParent, nav, runningInOuter))
        ? runningInOuter
        : nav?.parentElement === anchorParent
          ? nav
          : null;

      if (anchor) {
        if (!isAfterInParent(anchorParent, anchor, widget)) {
          anchorParent.insertBefore(widget, anchor.nextSibling || null);
        }
      } else if (!widget.isConnected) {
        anchorParent.insertBefore(widget, anchorParent.lastElementChild || null);
      }
    }

    function renderAll() {
      renderNavEntry();
      renderWidget();
      if (pageOpen) renderPage();
    }

    function extractTurnText(containerEl) {
      if (!containerEl) return '';
      const raw =
        containerEl.querySelector?.('[data-testid="planner-response-text"], [data-testid="user-message-bubble"], [data-markdown-root]')?.textContent ||
        containerEl.textContent ||
        '';
      return cleanTitle(raw, 120);
    }

    function decorateTurnButtonsAndCapture() {
      if (!doc) return;
      const txt = getText();
      const cid = activeConversationContext().conversationId;

      const userSteps = doc.querySelectorAll('[data-testid="user-input-step"]');
      if (cid !== lastSeededCid) {
        lastSeededCid = cid;
        for (const step of userSteps) seenSteps.add(step);
      } else {
        for (const step of userSteps) {
          if (seenSteps.has(step)) continue;
          seenSteps.add(step);
          const text = step.querySelector?.('[data-testid="user-message-bubble"]')?.textContent || step.textContent || '';
          const hit = detectFollowupCandidate(text);
          if (hit.matched) {
            void addItem(hit.title, { source: 'rule', showUndo: true });
          }
        }
      }

      const toolbars = doc.querySelectorAll('[data-testid="cascade-system-message-toolbar"]');
      for (const bar of toolbars) {
        if (bar.querySelector?.('[data-testid="ag-cmp-fu-turn-btn"]')) continue;
        if (bar.closest?.('[data-ag-cmp-voice-hidden="1"], [data-ag-cmp-voice-clean="1"]')) continue;
        const btn = doc.createElement('button');
        btn.type = 'button';
        btn.className = 'ag-cmp-fu-turn-btn';
        btn.setAttribute('data-testid', 'ag-cmp-fu-turn-btn');
        btn.setAttribute('title', txt.followupPinTurnTitle || 'Save to Follow-up');
        markNoTr(btn);
        btn.appendChild(svgIcon(doc, 'M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z', { width: 13, height: 13, strokeWidth: '1.8' }));
        btn.addEventListener('click', async (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          const scope = bar.closest?.('[data-testid="agent-response"]') || bar.parentElement?.parentElement;
          const snippet = extractTurnText(scope);
          if (!snippet) return;
          const res = await addItem(snippet, { source: 'manual' });
          if (res?.item) btn.setAttribute('data-saved', '1');
        });
        const firstNativeBtn = bar.querySelector?.('button:not([data-testid="ag-cmp-fu-turn-btn"])');
        const targetRow = firstNativeBtn?.parentElement || bar;
        targetRow.appendChild(btn);
      }
    }

    function onDocClickCapture(ev) {
      if (!getEnabled() || !pageOpen) return;
      const t = ev?.target;
      if (!t || navBtnEl?.contains?.(t) || pageEl?.contains?.(t)) return;
      if (t.closest?.('[data-testid="sidebar-navigation-items"], aside, nav, .bg-sidebar')) {
        if (t.closest?.('a, button, [role="button"]')) {
          closePage();
        }
      }
    }

    function onDocKeyDown(ev) {
      if (!getEnabled() || !pageOpen || ev?.key !== 'Escape') return;
      if (editingItemId) {
        editingItemId = '';
        renderPageList();
        return;
      }
      closePage();
    }

    function onWinResize() {
      if (pageOpen) positionPage();
    }

    if (doc?.addEventListener) {
      doc.addEventListener('click', onDocClickCapture, true);
      doc.addEventListener('keydown', onDocKeyDown, true);
    }
    win?.addEventListener?.('resize', onWinResize);

    function unmountAll() {
      clearTimeout(toastTimer);
      toastTimer = 0;
      toastEl?.remove?.();
      toastEl = null;
      pageEl?.remove?.();
      pageEl = null;
      pageRefs = null;
      pageOpen = false;
      editingItemId = '';
      navBtnEl?.remove?.();
      navBtnEl = null;
      navLabelEl = null;
      rootEl?.remove?.();
      rootEl = null;
      toggleEl = null;
      titleTextEl = null;
      countEl = null;
      addBtnEl = null;
      addRowEl = null;
      addInputEl = null;
      listEl = null;
      footEl = null;
      addOpen = false;
      lastWidgetSig = '';
      if (doc) {
        for (const sel of [
          '[data-testid="ag-cmp-fu-turn-btn"]',
          `[data-testid="${NAV_TESTID}"]`,
          `[data-testid="${WIDGET_TESTID}"]`,
          `[data-testid="${PAGE_TESTID}"]`,
        ]) {
          for (const node of doc.querySelectorAll?.(sel) || []) {
            node.remove?.();
          }
        }
      }
    }

    function sync() {
      if (!doc || isDestroyed()) return false;
      if (!getEnabled()) {
        unmountAll();
        return false;
      }
      const curPath = win?.location?.pathname || '';
      if (curPath !== lastPathname) {
        lastPathname = curPath;
        if (pageOpen) closePage();
      }
      if (!initialLoaded && !loadingInit) {
        loadingInit = true;
        void rpcCall('followup.list', {}).then((res) => {
          loadingInit = false;
          initialLoaded = true;
          if (res?.followups) applyFollowupsState(res.followups);
        });
      }
      mountNavEntry();
      mountSidebarWidget();
      renderNavEntry();
      renderWidget();
      if (pageOpen) positionPage();
      decorateTurnButtonsAndCapture();
      return Boolean(navBtnEl?.isConnected && rootEl?.isConnected);
    }

    function destroy() {
      if (doc?.removeEventListener) {
        doc.removeEventListener('click', onDocClickCapture, true);
        doc.removeEventListener('keydown', onDocKeyDown, true);
      }
      win?.removeEventListener?.('resize', onWinResize);
      unmountAll();
    }

    return {
      sync,
      addItem,
      applyFollowups: applyExternalFollowups,
      openPage,
      closePage,
      destroy,
      getDebugState: () => ({
        navMounted: Boolean(navBtnEl?.isConnected),
        mounted: Boolean(rootEl?.isConnected),
        pageOpen,
        pageTab,
        collapsed: fuState.collapsed,
        openCount: fuState.items.filter((i) => i.status !== 'done').length,
        totalCount: fuState.items.length,
      }),
    };
  }

  const api = {
    WIDGET_TESTID,
    NAV_TESTID,
    PAGE_TESTID,
    firstLeafText,
    detectFollowupCandidate,
    buildContinuePrompt,
    dayKeyLocal,
    dayShortLabel,
    computeFollowupAnalytics,
    filterFollowupItems,
    formatRelativeTime,
    buildSparklineSvg,
    createFollowupController,
  };
  if (typeof module === 'object' && module.exports) module.exports = api;
  G.__agCompanionFollowup = api;
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this);
