import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import test from 'node:test';
import { buildRendererBundle } from '../src/host/bundle-builder.mjs';
import { detectFollowupCandidate } from '../src/host/followup-rules.mjs';
import { createFollowupStore } from '../src/host/followup-store.mjs';
import { createMemoMcpHandler } from '../src/host/memo-mcp-server.mjs';
import { createCompanionStore } from '../src/host/store.mjs';
import { createRpcHandler } from '../sidecars/daemon/main.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

test('detectFollowupCandidate captures explicit line-start prefixes only and ignores conversational/code text', () => {
  const zhPrefix = detectFollowupCandidate('待办：补全 P1 单元测试并检查折叠态样式');
  assert.equal(zhPrefix.matched, true);
  assert.equal(zhPrefix.trigger, 'prefix');
  assert.equal(zhPrefix.title, '补全 P1 单元测试并检查折叠态样式');

  const zhMemo = detectFollowupCandidate('备忘：核对暗色主题边框对比度');
  assert.equal(zhMemo.matched, true);
  assert.equal(zhMemo.trigger, 'prefix');

  const enPrefix = detectFollowupCandidate('TODO: add keyboard shortcut for follow-up quick capture');
  assert.equal(enPrefix.matched, true);
  assert.equal(enPrefix.trigger, 'prefix');

  // Conversational mentions and questions must NOT be captured verbatim; handled by AI via MCP instead
  assert.equal(detectFollowupCandidate('这个方案先记着，回头优化一下配色的对比度').matched, false);
  assert.equal(detectFollowupCandidate('这个备忘能不能在对话中提到“先记一下这个思路”时自动记录？').matched, false);
  assert.equal(detectFollowupCandidate("Let's revisit this migration after P1 lands.").matched, false);

  // Code blocks must never false-trigger
  const codeOnly = detectFollowupCandidate('```js\n// TODO: refactor this helper later\n```');
  assert.equal(codeOnly.matched, false);

  const normalChat = detectFollowupCandidate('帮我把左侧按钮改成 12px 圆角');
  assert.equal(normalChat.matched, false);
});

test('followup-store manages add, deduplication, toggle, update, clearDone, and persistence', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-cmp-fu-'));
  try {
    let clock = 1_700_000_000_000;
    const store = createFollowupStore(dir, { now: () => ++clock });

    const r1 = store.add({
      title: 'Check dark mode hover bridge',
      conversationId: 'conv-123',
      conversationTitle: 'UI polish',
      source: 'manual',
    });
    assert.equal(r1.deduplicated, false);
    assert.equal(r1.item.status, 'open');

    // Duplicate open item in same conversation is deduplicated
    const rDup = store.add({
      title: 'check dark mode hover bridge',
      conversationId: 'conv-123',
      source: 'rule',
    });
    assert.equal(rDup.deduplicated, true);
    assert.equal(rDup.state.items.length, 1);

    // Toggle to done
    const toggled = store.toggle(r1.item.id);
    assert.equal(toggled.updated, true);
    assert.equal(toggled.item.status, 'done');

    // Update title
    const updated = store.update(r1.item.id, { title: 'Verify dark & light hover bridge' });
    assert.equal(updated.item.title, 'Verify dark & light hover bridge');

    // Add second open item and check UI flags persistence
    const r2 = store.add({ title: 'Remember to trim sidebar footer', conversationId: 'conv-456', source: 'rule' });
    store.setUi({ collapsed: true, showCompleted: true });

    const reloaded = createFollowupStore(dir, { now: () => clock });
    const list = reloaded.list();
    assert.equal(list.collapsed, true);
    assert.equal(list.showCompleted, true);
    assert.equal(list.items.length, 2);
    assert.equal(list.items[0].id, r2.item.id); // open items sorted before done items

    const cleared = reloaded.clearDone();
    assert.equal(cleared.removedCount, 1);
    assert.equal(cleared.state.items.length, 1);

    const removed = reloaded.remove(r2.item.id);
    assert.equal(removed.removed, true);
    assert.equal(reloaded.list().items.length, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('RPC handler and renderer bundle integrate follow-up workflow end-to-end', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-cmp-fu-rpc-'));
  try {
    const store = createCompanionStore(dir);
    const followupStore = createFollowupStore(dir);
    const rpc = createRpcHandler({
      store,
      usageReader: { collectUsageSince: () => ({ events: [], scannedFiles: 0 }) },
      followupStore,
      readOnboarding: () => false,
      appDataDir: dir,
    });

    const added = await rpc({
      method: 'followup.add',
      params: { title: 'Follow up on cache hit', conversationId: 'c-abc', conversationTitle: 'Memory design' },
    });
    assert.equal(added.item.conversationId, 'c-abc');
    assert.equal(added.followups.items.length, 1);

    assert.equal(store.getSettings().showSidebarWidget, true);
    const hidden = await rpc({ method: 'followup.setSidebarWidget', params: { visible: false } });
    assert.equal(hidden.showSidebarWidget, false);
    assert.equal(createCompanionStore(dir).getSettings().showSidebarWidget, false);
    assert.equal(followupStore.list().items[0].id, added.item.id);
    const shown = await rpc({ method: 'followup.setSidebarWidget', params: { visible: true } });
    assert.equal(shown.showSidebarWidget, true);

    const toggled = await rpc({ method: 'followup.toggle', params: { id: added.item.id } });
    assert.equal(toggled.item.status, 'done');

    const cleared = await rpc({ method: 'followup.clearDone', params: {} });
    assert.equal(cleared.removedCount, 1);
    assert.equal(cleared.followups.items.length, 0);

    // Renderer helper parity & bundle syntax compilation
    const sandbox = { globalThis: {} };
    sandbox.globalThis = sandbox;
    vm.runInNewContext(readFileSync(resolve(ROOT, 'src', 'renderer', 'i18n.js'), 'utf8'), sandbox);
    vm.runInNewContext(readFileSync(resolve(ROOT, 'src', 'renderer', 'followup-widget.js'), 'utf8'), sandbox);

    const fu = sandbox.__agCompanionFollowup;
    const zh = sandbox.__agCompanionI18n.getLocale('zh-CN');
    const en = sandbox.__agCompanionI18n.getLocale('en');
    assert.equal(fu.NAV_TESTID, 'ag-cmp-followup-nav');
    assert.equal(fu.PAGE_TESTID, 'ag-cmp-followup-page');
    assert.equal(fu.WIDGET_TESTID, 'ag-cmp-followup-widget');
    assert.equal(zh.followupNavTitle, '跟进');
    assert.equal(en.followupNavTitle, 'Follow up');
    assert.equal(fu.detectFollowupCandidate('待办：明天改图标').matched, true);
    assert.equal(fu.detectFollowupCandidate('这个方案先记着，明天改图标').matched, false);
    assert.match(fu.buildContinuePrompt({ title: '修暗色主题', conversationTitle: '视觉优化' }, zh), /继续推进.*修暗色主题.*视觉优化/);

    const bundle = buildRendererBundle({
      rootDir: ROOT,
      origin: 'https://127.0.0.1:12345',
      version: '0.1.0',
      initialState: { followups: followupStore.list() },
    });
    new vm.Script(bundle.script);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('mountNavEntry yields to agy-powertools running group and skips redundant DOM moves', () => {
  const makeEl = (tag) => {
    const attrs = new Map();
    const el = {
      tagName: tag.toUpperCase(),
      children: [],
      parentElement: null,
      style: {},
      className: '',
      textContent: '',
      hidden: false,
      get nextSibling() {
        if (!this.parentElement) return null;
        const arr = this.parentElement.children;
        const idx = arr.indexOf(this);
        return idx >= 0 && idx + 1 < arr.length ? arr[idx + 1] : null;
      },
      get nextElementSibling() {
        return this.nextSibling;
      },
      get isConnected() {
        let cur = this;
        while (cur?.parentElement) cur = cur.parentElement;
        return cur === body || cur === doc.documentElement;
      },
      setAttribute: (k, v) => attrs.set(k, String(v)),
      getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
      hasAttribute: (k) => attrs.has(k),
      removeAttribute: (k) => attrs.delete(k),
      addEventListener: () => {},
      removeEventListener: () => {},
      appendChild(ch) {
        if (ch.parentElement) {
          const prev = ch.parentElement.children;
          const i = prev.indexOf(ch);
          if (i >= 0) prev.splice(i, 1);
        }
        ch.parentElement = this;
        this.children.push(ch);
        return ch;
      },
      insertBefore(ch, ref) {
        if (ch.parentElement) {
          const prev = ch.parentElement.children;
          const i = prev.indexOf(ch);
          if (i >= 0) prev.splice(i, 1);
        }
        ch.parentElement = this;
        if (!ref) {
          this.children.push(ch);
        } else {
          const idx = this.children.indexOf(ref);
          if (idx >= 0) this.children.splice(idx, 0, ch);
          else this.children.push(ch);
        }
        return ch;
      },
      remove() {
        if (!this.parentElement) return;
        const arr = this.parentElement.children;
        const i = arr.indexOf(this);
        if (i >= 0) arr.splice(i, 1);
        this.parentElement = null;
      },
      contains(target) {
        let cur = target;
        while (cur) {
          if (cur === this) return true;
          cur = cur.parentElement;
        }
        return false;
      },
      querySelector: () => null,
      querySelectorAll: () => [],
      closest: () => null,
    };
    return el;
  };

  const docElement = makeEl('html');
  const body = makeEl('body');
  docElement.appendChild(body);
  const sidebarWrap = makeEl('aside');
  const navParent = makeEl('div');
  navParent.setAttribute('data-testid', 'sidebar-navigation-items');
  const custLink = makeEl('a');
  custLink.setAttribute('href', '/customizations');
  const ptWrap = makeEl('span');
  ptWrap.setAttribute('data-agy-powertools-root', 'management');
  const ptTrigger = makeEl('a');
  ptTrigger.setAttribute('data-testid', 'agy-management-trigger');
  ptWrap.appendChild(ptTrigger);
  const runningWrap = makeEl('span');
  runningWrap.setAttribute('data-agy-powertools-root', 'sidebar-running-group');

  navParent.appendChild(custLink);
  navParent.appendChild(ptWrap);
  navParent.appendChild(runningWrap);
  sidebarWrap.appendChild(navParent);
  body.appendChild(sidebarWrap);

  let insertCalls = 0;
  const origInsertBefore = navParent.insertBefore.bind(navParent);
  navParent.insertBefore = (ch, ref) => {
    insertCalls++;
    return origInsertBefore(ch, ref);
  };

  const doc = {
    documentElement: docElement,
    body,
    createElement: (tag) => makeEl(tag),
    createElementNS: (_ns, tag) => makeEl(tag),
    querySelector(sel) {
      if (sel === 'a[href="/customizations"]') return custLink;
      if (sel === '[data-testid="agy-management-trigger"]') return ptTrigger;
      if (sel === '[data-agy-powertools-root="sidebar-running-group"]') return runningWrap;
      if (sel === '[data-testid="sidebar-navigation-items"]') return navParent;
      return null;
    },
    querySelectorAll: () => [],
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  const sandbox = { globalThis: {}, setTimeout, clearTimeout };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(readFileSync(resolve(ROOT, 'src', 'renderer', 'i18n.js'), 'utf8'), sandbox);
  vm.runInNewContext(readFileSync(resolve(ROOT, 'src', 'renderer', 'followup-widget.js'), 'utf8'), sandbox);

  const ctl = sandbox.__agCompanionFollowup.createFollowupController({
    doc,
    win: { location: { pathname: '/' }, addEventListener: () => {}, removeEventListener: () => {} },
    getLang: () => 'zh-CN',
    initialFollowups: { collapsed: false, showCompleted: false, items: [] },
  });

  ctl.sync();
  const afterFirst = navParent.children.map((c) => c.getAttribute('data-testid') || c.getAttribute('data-agy-powertools-root') || c.getAttribute('href'));
  assert.deepEqual(afterFirst, ['ag-cmp-followup-nav', '/customizations', 'management', 'sidebar-running-group']);
  assert.equal(insertCalls, 1);

  // Repeated syncs must emit zero extra insertBefore calls
  ctl.sync();
  ctl.sync();
  assert.equal(insertCalls, 1);
  ctl.destroy();
});

test('Bento workspace renders analytics, switches tabs, and controls sidebar preview visibility', async () => {
  const sandbox = { globalThis: {}, setTimeout, clearTimeout };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(readFileSync(resolve(ROOT, 'src', 'renderer', 'i18n.js'), 'utf8'), sandbox);
  vm.runInNewContext(readFileSync(resolve(ROOT, 'src', 'renderer', 'followup-widget.js'), 'utf8'), sandbox);

  const fu = sandbox.__agCompanionFollowup;
  const baseNoon = new Date(2026, 10, 29, 12, 0, 0, 0).getTime(); // 2026-11-29 12:00 local
  const dayMs = 86_400_000;
  const items = [
    {
      id: 'i1',
      title: 'Polish Bento header glass',
      note: 'Check dark hairline border',
      source: 'manual',
      status: 'open',
      conversationId: 'conv-a',
      conversationTitle: 'UI polish',
      createdAtMs: baseNoon - 300_000,
      updatedAtMs: baseNoon - 300_000,
      completedAtMs: null,
    },
    {
      id: 'i2',
      title: 'Fix sidebar spacing edge case',
      note: '',
      source: 'rule',
      status: 'open',
      conversationId: '',
      conversationTitle: '',
      createdAtMs: baseNoon - 2 * dayMs,
      updatedAtMs: baseNoon - 2 * dayMs,
      completedAtMs: null,
    },
    {
      id: 'i3',
      title: 'Ship P0 dual-arc ring',
      note: 'Verified with SQLite reader',
      source: 'manual',
      status: 'done',
      conversationId: 'conv-a',
      conversationTitle: 'UI polish',
      createdAtMs: baseNoon - 5 * dayMs,
      updatedAtMs: baseNoon - dayMs,
      completedAtMs: baseNoon - dayMs,
    },
    {
      id: 'i4',
      title: 'Initial repo scaffold',
      note: '',
      source: 'rule',
      status: 'done',
      conversationId: 'conv-b',
      conversationTitle: 'Bootstrap',
      createdAtMs: baseNoon - 10 * dayMs,
      updatedAtMs: baseNoon - 9 * dayMs,
      completedAtMs: baseNoon - 9 * dayMs,
    },
  ];

  const stats = fu.computeFollowupAnalytics(items, {
    nowMs: baseNoon,
    activeConversationId: 'conv-a',
    days: 14,
  });
  assert.equal(stats.openCount, 2);
  assert.equal(stats.doneCount, 2);
  assert.equal(stats.totalCount, 4);
  assert.equal(stats.manualOpenCount, 1);
  assert.equal(stats.ruleOpenCount, 1);
  assert.equal(stats.completionRate, 50);
  assert.equal(stats.doneLast7d, 1);
  assert.equal(stats.createdToday, 1);
  assert.equal(stats.linkedConversationCount, 2);
  assert.equal(stats.activeChatOpenCount, 1);
  assert.equal(stats.standaloneCount, 1);
  assert.equal(stats.withNoteCount, 2);
  assert.equal(stats.dailyBuckets.length, 14);
  assert.equal(stats.created14d, 4);
  assert.equal(stats.completed14d, 2);

  assert.equal(
    fu.filterFollowupItems(items, { statusFilter: 'open', sourceFilter: 'current_chat', activeConversationId: 'conv-a' })
      .length,
    1,
  );
  assert.equal(
    fu.filterFollowupItems(items, { statusFilter: 'all', sourceFilter: 'rule', searchQuery: 'sidebar' }).length,
    1,
  );
  assert.equal(
    fu.filterFollowupItems(items, { statusFilter: 'all', sourceFilter: 'all', searchQuery: 'SQLite' }).length,
    1,
  );

  // Mock DOM verification for openPage(), Bento sections, and Overview <-> Memory tab switch
  const makeNode = (tag) => {
    const attrs = new Map();
    const listeners = new Map();
    const node = {
      tagName: tag.toUpperCase(),
      children: [],
      parentElement: null,
      style: {},
      className: '',
      _textContent: '',
      get textContent() {
        return this._textContent;
      },
      set textContent(v) {
        this._textContent = String(v ?? '');
        if (this._textContent === '') this.children = [];
      },
      hidden: false,
      value: '',
      scrollTop: 0,
      get isConnected() {
        let cur = this;
        while (cur?.parentElement) cur = cur.parentElement;
        return cur === docEl;
      },
      setAttribute: (k, v) => attrs.set(k, String(v)),
      getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
      hasAttribute: (k) => attrs.has(k),
      removeAttribute: (k) => attrs.delete(k),
      addEventListener: (ev, fn) => {
        if (!listeners.has(ev)) listeners.set(ev, []);
        listeners.get(ev).push(fn);
      },
      removeEventListener: () => {},
      dispatchEvent(ev) {
        const list = listeners.get(ev.type) || [];
        return Promise.all(list.map((fn) => fn(ev)));
      },
      click() {
        return this.dispatchEvent({ type: 'click', preventDefault() {}, stopPropagation() {} });
      },
      appendChild(ch) {
        ch.parentElement = this;
        this.children.push(ch);
        return ch;
      },
      insertBefore(ch, ref) {
        ch.parentElement = this;
        const idx = ref ? this.children.indexOf(ref) : -1;
        if (idx >= 0) this.children.splice(idx, 0, ch);
        else this.children.push(ch);
        return ch;
      },
      remove() {
        if (!this.parentElement) return;
        const i = this.parentElement.children.indexOf(this);
        if (i >= 0) this.parentElement.children.splice(i, 1);
        this.parentElement = null;
      },
      contains(target) {
        let cur = target;
        while (cur) {
          if (cur === this) return true;
          cur = cur.parentElement;
        }
        return false;
      },
      closest: () => null,
      focus: () => {},
    };
    return node;
  };

  const docEl = makeNode('html');
  const body = makeNode('body');
  docEl.appendChild(body);
  const sidebar = body.appendChild(makeNode('aside'));
  const nav = sidebar.appendChild(makeNode('nav'));
  nav.setAttribute('data-testid', 'sidebar-navigation-items');

  const findByAttr = (rootNode, attr, val) => {
    if (rootNode.getAttribute(attr) === val) return rootNode;
    for (const c of rootNode.children) {
      const hit = findByAttr(c, attr, val);
      if (hit) return hit;
    }
    return null;
  };

  const doc = {
    documentElement: docEl,
    body,
    createElement: (t) => makeNode(t),
    createElementNS: (_ns, t) => makeNode(t),
    querySelector: (sel) => {
      const m = /^\[([a-zA-Z0-9-]+)="([^"]+)"\]$/.exec(sel);
      if (m) return findByAttr(docEl, m[1], m[2]);
      return null;
    },
    querySelectorAll: () => [],
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  let saveAvailable = true;
  const writes = [];
  const memoryRequests = [];
  const initialFollowups = { collapsed: false, showCompleted: false, items };
  const ctl = fu.createFollowupController({
    doc,
    win: { innerWidth: 1280, innerHeight: 800, location: { pathname: '/' }, addEventListener: () => {}, removeEventListener: () => {} },
    getLang: () => 'zh-CN',
    initialFollowups,
    async rpcCall(method, params) {
      if (method.startsWith('memory.')) {
        memoryRequests.push(method);
        if (method === 'memory.projects') return { projects: [{ path: '/fixture/project', name: 'Project' }] };
        return { memory: { path: params.path, summary: params.summary ?? 'Keep the UI compact.' } };
      }
      assert.equal(method, 'followup.setSidebarWidget');
      writes.push(params.visible);
      return saveAvailable ? { showSidebarWidget: params.visible } : null;
    },
  });

  ctl.sync();
  const navButton = findByAttr(nav, 'data-testid', 'ag-cmp-followup-nav');
  const widget = findByAttr(sidebar, 'data-testid', 'ag-cmp-followup-widget');
  assert.ok(navButton);
  assert.ok(widget);
  await navButton.click();
  const pageNode = doc.querySelector('[data-testid="ag-cmp-followup-page"]');
  assert.ok(pageNode, 'Workspace page node should mount');
  const metricsNode = findByAttr(pageNode, 'data-testid', 'ag-cmp-page-metrics');
  const listCardNode = findByAttr(pageNode, 'data-testid', 'ag-cmp-page-list-card');
  const activityNode = findByAttr(pageNode, 'data-testid', 'ag-cmp-page-activity');
  const memoryNode = findByAttr(pageNode, 'data-testid', 'ag-cmp-page-memory');
  const tabMemoryBtn = findByAttr(pageNode, 'data-testid', 'ag-cmp-page-tab-memory');
  const tabOverviewBtn = findByAttr(pageNode, 'data-testid', 'ag-cmp-page-tab-overview');

  assert.equal(sandbox.__agCompanionI18n.getLocale('zh-CN').followupEmpty, '暂无待办');

  const hasClass = (node, token) => {
    if (String(node.className || '').split(/\s+/).includes(token)) return true;
    return (node.children || []).some((ch) => hasClass(ch, token));
  };

  assert.equal(hasClass(widget, 'ag-cmp-fu-item-title'), true);
  assert.equal(hasClass(widget, 'ag-cmp-fu-item-meta'), false);
  assert.equal(hasClass(listCardNode, 'ag-cmp-chat-chip'), true);
  assert.equal(metricsNode.children.length, 3, 'Should render 3 Apple Bento KPI cards');
  assert.ok(listCardNode, 'Should render main follow-up list Bento card');
  assert.ok(activityNode, 'Should render 14-day activity Bento card');
  assert.equal(memoryNode.hidden, true, 'Memory preview tab starts hidden');
  assert.equal(hasClass(pageNode, 'ag-cmp-meta-line'), false);
  assert.equal(hasClass(pageNode, 'ag-cmp-empty-hint'), false);
  assert.equal(hasClass(pageNode, 'ag-cmp-rules-strip'), false);
  assert.equal(hasClass(pageNode, 'ag-cmp-card-foot-info'), false);

  // Load and edit a summary only after opening Project Memory.
  assert.deepEqual(memoryRequests, []);
  await tabMemoryBtn.click();
  assert.equal(ctl.getDebugState().pageTab, 'memory');
  assert.equal(memoryNode.hidden, false);
  assert.equal(memoryNode.children.length, 1);
  assert.equal(hasClass(memoryNode, 'ag-cmp-memory-desc'), false);
  const directory = findByAttr(memoryNode, 'data-testid', 'ag-cmp-memory-directory');
  const summary = findByAttr(memoryNode, 'data-testid', 'ag-cmp-memory-summary');
  const saveMemory = findByAttr(memoryNode, 'data-testid', 'ag-cmp-memory-save');
  assert.equal(summary.disabled, true);
  directory.value = '/fixture/project';
  await directory.parentElement.dispatchEvent({ type: 'submit', preventDefault() {} });
  assert.equal(summary.value, 'Keep the UI compact.');
  assert.equal(saveMemory.disabled, true);
  summary.value = 'Use no runtime dependencies.';
  await summary.dispatchEvent({ type: 'input' });
  assert.equal(saveMemory.disabled, false);
  await saveMemory.click();
  assert.equal(saveMemory.disabled, true);
  assert.equal(findByAttr(memoryNode, 'role', 'status').textContent, '已保存');
  assert.deepEqual(memoryRequests, ['memory.projects', 'memory.get', 'memory.save']);

  tabOverviewBtn.click();
  assert.equal(ctl.getDebugState().pageTab, 'overview');
  assert.equal(memoryNode.hidden, true);

  const visibilitySwitch = findByAttr(pageNode, 'data-testid', 'ag-cmp-page-sidebar-widget-switch');
  assert.equal(findByAttr(pageNode, 'data-testid', 'ag-cmp-page-refresh'), null);
  assert.equal(visibilitySwitch.getAttribute('role'), 'switch');
  assert.equal(visibilitySwitch.getAttribute('aria-checked'), 'true');
  assert.equal(widget.hidden, false);

  await visibilitySwitch.click();
  ctl.sync();
  assert.equal(visibilitySwitch.getAttribute('aria-checked'), 'false');
  assert.equal(widget.hidden, true);
  assert.equal(navButton.isConnected, true);
  assert.equal(ctl.getDebugState().totalCount, items.length);

  await navButton.click();
  assert.equal(pageNode.hidden, true);
  await navButton.click();
  assert.equal(pageNode.hidden, false);
  await visibilitySwitch.click();
  assert.equal(visibilitySwitch.getAttribute('aria-checked'), 'true');
  assert.equal(widget.hidden, false);

  ctl.applyFollowups({ showSidebarWidget: false });
  assert.equal(visibilitySwitch.getAttribute('aria-checked'), 'false');
  assert.equal(widget.hidden, true);
  ctl.applyFollowups(initialFollowups);
  assert.equal(widget.hidden, true);
  assert.equal(ctl.getDebugState().totalCount, items.length);
  saveAvailable = false;
  await visibilitySwitch.click();
  assert.equal(widget.hidden, true);
  assert.equal(visibilitySwitch.getAttribute('aria-checked'), 'false');
  assert.equal(visibilitySwitch.disabled, false);
  assert.ok(findByAttr(docEl, 'data-testid', 'ag-cmp-fu-toast'));
  assert.deepEqual(writes, [false, true, true]);

  ctl.destroy();

  // Bundle compilation check
  const dir = mkdtempSync(join(tmpdir(), 'agy-cmp-fu-bundle-'));
  try {
    const bundle = buildRendererBundle({
      rootDir: ROOT,
      origin: 'https://127.0.0.1:12345',
      version: '0.1.0',
      initialState: { followups: { collapsed: false, showCompleted: false, items } },
    });
    new vm.Script(bundle.script);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('followup-store reloads external agent writes and MCP handler exposes memo tools', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-cmp-fu-mcp-'));
  try {
    let clock = 1_750_000_000_000;
    const primaryStore = createFollowupStore(dir, { now: () => ++clock });
    const mcpStore = createFollowupStore(dir, { now: () => ++clock });
    const mcp = createMemoMcpHandler({ followupStore: mcpStore, version: '0.1.0' });

    // Initialize + notification + tools/list
    const initRes = await mcp({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-03-26' },
    });
    assert.equal(initRes.result.protocolVersion, '2025-03-26');
    assert.equal(initRes.result.serverInfo.name, 'agy-companion-memo');

    const notifRes = await mcp({ jsonrpc: '2.0', method: 'notifications/initialized' });
    assert.equal(notifRes, null);

    const listToolsRes = await mcp({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    assert.deepEqual(
      listToolsRes.result.tools.map((t) => t.name),
      ['memo_add', 'memo_list', 'memo_update', 'memo_toggle'],
    );

    // Validation error when title is missing
    const badAdd = await mcp({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'memo_add', arguments: { title: '   ' } },
    });
    assert.equal(badAdd.result.isError, true);

    // Valid memo_add via MCP writes source: 'agent' and reloads into primaryStore
    const okAdd = await mcp({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: {
        name: 'memo_add',
        arguments: {
          title: '为备忘补全 AI 提炼接入 MCP',
          note: '用户希望跨对话说“先记一下这个思路”时自动生成标题与上下文备注。',
          conversationId: 'conv-mcp-1',
          conversationTitle: '插件架构规划',
        },
      },
    });
    assert.equal(okAdd.result.isError, undefined);
    assert.equal(primaryStore.reload(), true);
    const reloaded = primaryStore.list();
    assert.equal(reloaded.items.length, 1);
    const saved = reloaded.items[0];
    assert.equal(saved.source, 'agent');
    assert.equal(saved.title, '为备忘补全 AI 提炼接入 MCP');
    assert.match(saved.note, /上下文备注/);

    // Subsequent reload with no external changes returns false
    assert.equal(primaryStore.reload(), false);

    // memo_update & memo_toggle
    await mcp({
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: { name: 'memo_update', arguments: { id: saved.id, note: '已上线并验证通过。' } },
    });
    await mcp({
      jsonrpc: '2.0',
      id: 6,
      method: 'tools/call',
      params: { name: 'memo_toggle', arguments: { id: saved.id } },
    });
    const listDone = await mcp({
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: { name: 'memo_list', arguments: { status: 'done' } },
    });
    assert.match(listDone.result.content[0].text, /为备忘补全 AI 提炼接入 MCP/);
    assert.equal(primaryStore.list().items[0].status, 'done');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('nav button omits numeric badge, firstLeafText drops step counts, and applyFollowups handles agent items', () => {
  const sandbox = { globalThis: {}, setTimeout, clearTimeout };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(readFileSync(resolve(ROOT, 'src', 'renderer', 'i18n.js'), 'utf8'), sandbox);
  vm.runInNewContext(readFileSync(resolve(ROOT, 'src', 'renderer', 'followup-widget.js'), 'utf8'), sandbox);

  const fu = sandbox.__agCompanionFollowup;
  const makeNode = (tag, text = '') => {
    const attrs = new Map();
    const node = {
      tagName: tag.toUpperCase(),
      children: [],
      parentElement: null,
      style: {},
      className: '',
      textContent: text,
      hidden: false,
      setAttribute: (k, v) => attrs.set(k, String(v)),
      getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
      hasAttribute: (k) => attrs.has(k),
      removeAttribute: (k) => attrs.delete(k),
      addEventListener: () => {},
      removeEventListener: () => {},
      appendChild(ch) {
        ch.parentElement = this;
        this.children.push(ch);
        return ch;
      },
      insertBefore(ch, ref) {
        ch.parentElement = this;
        const idx = ref ? this.children.indexOf(ref) : -1;
        if (idx >= 0) this.children.splice(idx, 0, ch);
        else this.children.push(ch);
        return ch;
      },
      remove() {
        if (!this.parentElement) return;
        const i = this.parentElement.children.indexOf(this);
        if (i >= 0) this.parentElement.children.splice(i, 1);
        this.parentElement = null;
      },
      contains: () => false,
      closest: () => null,
      get nextSibling() {
        if (!this.parentElement) return null;
        const arr = this.parentElement.children;
        const idx = arr.indexOf(this);
        return idx >= 0 && idx + 1 < arr.length ? arr[idx + 1] : null;
      },
      get isConnected() {
        let cur = this;
        while (cur?.parentElement) cur = cur.parentElement;
        return cur === docEl;
      },
    };
    return node;
  };

  // Nested DOM node resembling sidebar conversation link with trailing "525 步"
  const chatLink = makeNode('a');
  const rowDiv = makeNode('div');
  rowDiv.appendChild(makeNode('span', 'Antigravity UI 插件开源规划'));
  rowDiv.appendChild(makeNode('span', '525 步'));
  chatLink.appendChild(rowDiv);
  assert.equal(fu.firstLeafText(chatLink), 'Antigravity UI 插件开源规划');

  // Verify analytics & filtering handle agent source cleanly
  const mix = [
    { id: 'a1', title: 'Agent summary memo', note: 'Context', source: 'agent', status: 'open', createdAtMs: Date.now(), updatedAtMs: Date.now() },
    { id: 'm1', title: 'Manual memo', note: '', source: 'manual', status: 'open', createdAtMs: Date.now(), updatedAtMs: Date.now() },
  ];
  const st = fu.computeFollowupAnalytics(mix, { nowMs: Date.now() });
  assert.equal(st.agentOpenCount, 1);
  assert.equal(st.manualOpenCount, 1);
  assert.equal(fu.filterFollowupItems(mix, { sourceFilter: 'agent' }).length, 1);

  // Verify mounted sidebar nav item contains NO .ag-cmp-nav-badge even with open items
  const docEl = makeNode('html');
  const body = makeNode('body');
  docEl.appendChild(body);
  const aside = makeNode('aside');
  const navWrap = makeNode('div');
  navWrap.setAttribute('data-testid', 'sidebar-navigation-items');
  const cust = makeNode('a');
  cust.setAttribute('href', '/customizations');
  navWrap.appendChild(cust);
  aside.appendChild(navWrap);
  body.appendChild(aside);

  const findAttr = (n, k, v) => {
    if (n.getAttribute(k) === v) return n;
    for (const c of n.children) {
      const hit = findAttr(c, k, v);
      if (hit) return hit;
    }
    return null;
  };

  const doc = {
    documentElement: docEl,
    body,
    createElement: (t) => makeNode(t),
    createElementNS: (_ns, t) => makeNode(t),
    querySelector: (sel) => {
      if (sel === 'a[href="/customizations"]') return cust;
      if (sel === '[data-testid="sidebar-navigation-items"]') return navWrap;
      const m = /^\[([a-zA-Z0-9-]+)="([^"]+)"\]$/.exec(sel);
      return m ? findAttr(docEl, m[1], m[2]) : null;
    },
    querySelectorAll: () => [],
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  const ctl = fu.createFollowupController({
    doc,
    win: { location: { pathname: '/' }, addEventListener: () => {}, removeEventListener: () => {} },
    getLang: () => 'zh-CN',
    initialFollowups: { collapsed: false, showCompleted: false, items: [mix[1]] },
  });
  ctl.sync();
  const navBtn = findAttr(navWrap, 'data-testid', fu.NAV_TESTID);
  assert.ok(navBtn, 'Nav item should mount');
  assert.equal(navBtn.children.some((ch) => String(ch.className || '').includes('ag-cmp-nav-badge')), false);

  ctl.applyFollowups({ collapsed: false, showCompleted: false, items: mix });
  assert.equal(ctl.getDebugState().openCount, 2);
  const toast = findAttr(body, 'data-testid', 'ag-cmp-fu-toast');
  assert.ok(toast, 'Applying external agent item triggers toast');
  assert.match(toast.children[0].textContent, /Agent summary memo/);
  ctl.destroy();
});

test('memo-mcp-server starts and serves initialize + tools/list when invoked via symlink', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-cmp-symlink-mcp-'));
  try {
    const linkRoot = join(dir, 'plugin-link');
    symlinkSync(ROOT, linkRoot, 'dir');
    const entrypoint = join(linkRoot, 'src', 'host', 'memo-mcp-server.mjs');
    const payload =
      JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } }) +
      '\n' +
      JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) +
      '\n';

    const proc = spawnSync(process.execPath, [entrypoint], {
      input: payload,
      encoding: 'utf8',
      env: { ...process.env, AGY_COMPANION_DATA_DIR: join(dir, 'data') },
    });

    assert.equal(proc.status, 0);
    const lines = proc.stdout.trim().split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
    assert.equal(lines.length, 2);
    assert.equal(lines[0].id, 1);
    assert.equal(lines[0].result.serverInfo.name, 'agy-companion-memo');
    assert.equal(lines[1].id, 2);
    assert.deepEqual(
      lines[1].result.tools.map((t) => t.name),
      ['memo_add', 'memo_list', 'memo_update', 'memo_toggle'],
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
