import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const FOLLOWUP_SCHEMA_VERSION = 1;
const MAX_ITEMS = 200;
const MAX_TITLE_LEN = 160;
const MAX_NOTE_LEN = 600;

function sanitizeTitle(raw) {
  return String(raw || '')
    .replace(/\r?\n+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_TITLE_LEN);
}

function sanitizeNote(raw) {
  return String(raw || '').trim().slice(0, MAX_NOTE_LEN);
}

function sanitizeConversationId(raw) {
  const s = String(raw || '').trim();
  return /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(s) ? s : '';
}

function normalizeSource(raw) {
  if (raw === 'rule') return 'rule';
  if (raw === 'agent') return 'agent';
  return 'manual';
}

function sanitizeItem(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const title = sanitizeTitle(raw.title);
  if (!title) return null;
  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : randomUUID();
  const status = raw.status === 'done' ? 'done' : 'open';
  const source = normalizeSource(raw.source);
  const createdAtMs = Number.isFinite(Number(raw.createdAtMs)) ? Number(raw.createdAtMs) : Date.now();
  const updatedAtMs = Number.isFinite(Number(raw.updatedAtMs)) ? Number(raw.updatedAtMs) : createdAtMs;
  const completedAtMs =
    status === 'done'
      ? Number.isFinite(Number(raw.completedAtMs))
        ? Number(raw.completedAtMs)
        : updatedAtMs
      : null;

  return {
    id,
    title,
    note: sanitizeNote(raw.note),
    conversationId: sanitizeConversationId(raw.conversationId),
    conversationTitle: sanitizeTitle(raw.conversationTitle),
    source,
    status,
    createdAtMs,
    updatedAtMs,
    completedAtMs,
  };
}

function writeJsonAtomic(filePath, payload) {
  const dir = dirname(filePath);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmpPath = join(dir, `.followups.${process.pid}.${randomBytes(6).toString('hex')}.tmp`);
  try {
    writeFileSync(tmpPath, JSON.stringify(payload, null, 2) + '\n', { encoding: 'utf8', flag: 'wx', mode: 0o600 });
    renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      rmSync(tmpPath, { force: true });
    } catch {}
    throw err;
  }
}

function sortItems(items) {
  const open = [];
  const done = [];
  for (const item of items) {
    if (item.status === 'done') done.push(item);
    else open.push(item);
  }
  open.sort((a, b) => b.createdAtMs - a.createdAtMs);
  done.sort((a, b) => (b.completedAtMs || b.updatedAtMs) - (a.completedAtMs || a.updatedAtMs));
  return [...open, ...done];
}

function capItems(items) {
  if (items.length <= MAX_ITEMS) return items;
  return sortItems(items).slice(0, MAX_ITEMS);
}

export function createFollowupStore(dataDir, { now = () => Date.now() } = {}) {
  const filePath = join(dataDir, 'followups.json');

  function readFileSig() {
    try {
      const st = statSync(filePath);
      return `${st.ino || 0}:${st.mtimeMs}:${st.size}`;
    } catch {
      return 'missing';
    }
  }

  function load() {
    const empty = {
      schemaVersion: FOLLOWUP_SCHEMA_VERSION,
      collapsed: false,
      showCompleted: false,
      items: [],
    };
    try {
      if (!existsSync(filePath)) return empty;
      const parsed = JSON.parse(readFileSync(filePath, 'utf8'));
      if (!parsed || typeof parsed !== 'object') return empty;
      const items = Array.isArray(parsed.items)
        ? parsed.items.map(sanitizeItem).filter(Boolean)
        : [];
      return {
        schemaVersion: FOLLOWUP_SCHEMA_VERSION,
        collapsed: Boolean(parsed.collapsed),
        showCompleted: Boolean(parsed.showCompleted),
        items: sortItems(capItems(items)),
      };
    } catch {
      return empty;
    }
  }

  let lastFileSig = readFileSig();
  let state = load();

  /**
   * Reload state from disk when another process (e.g., MCP memo server) has updated followups.json.
   */
  function reload() {
    const sig = readFileSig();
    if (sig === lastFileSig) return false;
    state = load();
    lastFileSig = sig;
    return true;
  }

  function persist() {
    writeJsonAtomic(filePath, state);
    lastFileSig = readFileSig();
  }

  function snapshotState() {
    return {
      collapsed: state.collapsed,
      showCompleted: state.showCompleted,
      items: sortItems(state.items).map((i) => ({ ...i })),
    };
  }

  function list() {
    reload();
    return snapshotState();
  }

  function add(payload = {}) {
    reload();
    const title = sanitizeTitle(payload.title);
    if (!title) {
      throw new Error('Follow-up title is required');
    }
    const conversationId = sanitizeConversationId(payload.conversationId);
    const normalizedTitle = title.toLowerCase();

    const existing = state.items.find(
      (it) =>
        it.status === 'open' &&
        it.conversationId === conversationId &&
        it.title.toLowerCase() === normalizedTitle,
    );
    if (existing) {
      return {
        item: { ...existing },
        deduplicated: true,
        state: snapshotState(),
      };
    }

    const ts = now();
    const item = {
      id: randomUUID(),
      title,
      note: sanitizeNote(payload.note),
      conversationId,
      conversationTitle: sanitizeTitle(payload.conversationTitle),
      source: normalizeSource(payload.source),
      status: 'open',
      createdAtMs: ts,
      updatedAtMs: ts,
      completedAtMs: null,
    };

    state = {
      ...state,
      items: sortItems(capItems([item, ...state.items])),
    };
    persist();
    return {
      item: { ...item },
      deduplicated: false,
      state: snapshotState(),
    };
  }

  function toggle(id) {
    reload();
    const idx = state.items.findIndex((it) => it.id === id);
    if (idx < 0) return { updated: false, state: snapshotState() };
    const prev = state.items[idx];
    const ts = now();
    const nextStatus = prev.status === 'done' ? 'open' : 'done';
    const nextItem = {
      ...prev,
      status: nextStatus,
      updatedAtMs: ts,
      completedAtMs: nextStatus === 'done' ? ts : null,
    };
    const nextItems = [...state.items];
    nextItems[idx] = nextItem;
    state = { ...state, items: sortItems(nextItems) };
    persist();
    return { updated: true, item: { ...nextItem }, state: snapshotState() };
  }

  function update(id, patch = {}) {
    reload();
    const idx = state.items.findIndex((it) => it.id === id);
    if (idx < 0) return { updated: false, state: snapshotState() };
    const prev = state.items[idx];
    const nextTitle = patch.title !== undefined ? sanitizeTitle(patch.title) : prev.title;
    if (!nextTitle) throw new Error('Follow-up title cannot be empty');
    const nextNote = patch.note !== undefined ? sanitizeNote(patch.note) : prev.note;
    const nextItem = {
      ...prev,
      title: nextTitle,
      note: nextNote,
      updatedAtMs: now(),
    };
    const nextItems = [...state.items];
    nextItems[idx] = nextItem;
    state = { ...state, items: sortItems(nextItems) };
    persist();
    return { updated: true, item: { ...nextItem }, state: snapshotState() };
  }

  function remove(id) {
    reload();
    const before = state.items.length;
    const nextItems = state.items.filter((it) => it.id !== id);
    if (nextItems.length === before) return { removed: false, state: snapshotState() };
    state = { ...state, items: nextItems };
    persist();
    return { removed: true, state: snapshotState() };
  }

  function clearDone() {
    reload();
    const before = state.items.length;
    const nextItems = state.items.filter((it) => it.status !== 'done');
    const removedCount = before - nextItems.length;
    if (removedCount > 0) {
      state = { ...state, items: nextItems };
      persist();
    }
    return { removedCount, state: snapshotState() };
  }

  function setUi(patch = {}) {
    reload();
    let changed = false;
    let collapsed = state.collapsed;
    let showCompleted = state.showCompleted;
    if (typeof patch.collapsed === 'boolean' && patch.collapsed !== collapsed) {
      collapsed = patch.collapsed;
      changed = true;
    }
    if (typeof patch.showCompleted === 'boolean' && patch.showCompleted !== showCompleted) {
      showCompleted = patch.showCompleted;
      changed = true;
    }
    if (changed) {
      state = { ...state, collapsed, showCompleted };
      persist();
    }
    return snapshotState();
  }

  return {
    filePath,
    list,
    reload,
    add,
    toggle,
    update,
    remove,
    clearDone,
    setUi,
  };
}
