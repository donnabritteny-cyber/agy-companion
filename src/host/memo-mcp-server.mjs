import { readFileSync, realpathSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { createFollowupStore } from './followup-store.mjs';
import { getPluginDataDir } from './paths.mjs';

export const SUPPORTED_PROTOCOLS = ['2025-03-26', '2024-11-05'];

const TITLE_DESCRIPTION = 'One short action phrase. Aim for at most 12 CJK characters or 24 Latin characters. Put details in note.';

export const TOOLS = [
  {
    name: 'memo_add',
    description:
      'Save a follow-up or memo to Agy Companion. Summarize the topic in title and put context or next steps in note.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        title: {
          type: 'string',
          description: TITLE_DESCRIPTION,
        },
        note: {
          type: 'string',
          description: 'Optional 1-3 sentence context, decision, or next step.',
        },
        conversationId: {
          type: 'string',
          description: 'Optional current Antigravity Conversation ID to link back to.',
        },
        conversationTitle: {
          type: 'string',
          description: 'Optional short human title of the linked conversation.',
        },
      },
      required: ['title'],
    },
  },
  {
    name: 'memo_list',
    description: 'List saved Agy Companion memos and follow-up items.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        status: {
          type: 'string',
          enum: ['open', 'done', 'all'],
          description: 'Filter by item status (default: open).',
        },
        limit: {
          type: 'integer',
          description: 'Maximum number of items to return (1-100, default: 25).',
        },
      },
    },
  },
  {
    name: 'memo_update',
    description: 'Update the title or note of an existing Agy Companion memo item.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        id: { type: 'string', description: 'Follow-up item ID.' },
        title: { type: 'string', description: TITLE_DESCRIPTION },
        note: { type: 'string', description: 'Updated context note.' },
      },
      required: ['id'],
    },
  },
  {
    name: 'memo_toggle',
    description: 'Toggle an Agy Companion memo item between open and done.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        id: { type: 'string', description: 'Follow-up item ID.' },
      },
      required: ['id'],
    },
  },
];

function toolError(text) {
  return { isError: true, content: [{ type: 'text', text: String(text || 'Error') }] };
}

function toolText(text) {
  return { content: [{ type: 'text', text: String(text || '') }] };
}

function readVersion() {
  try {
    const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
    const pkg = JSON.parse(readFileSync(resolve(rootDir, 'plugin.json'), 'utf8'));
    return String(pkg?.version || '0.1.0');
  } catch {
    return '0.1.0';
  }
}

/**
 * Consume a one-time handoff marker written by the PreInvocation memo hook so
 * a follow-up `memo_add` call from the main model in the same turn does not
 * create a duplicate item with a slightly different title.
 */
function consumePendingHookMemo(followupStore, conversationId, title) {
  if (!conversationId || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(conversationId)) return null;
  if (typeof followupStore?.filePath !== 'string' || !followupStore.filePath) return null;
  const markerPath = join(dirname(followupStore.filePath), 'memo-router', `pending-${conversationId}.json`);
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(markerPath, 'utf8'));
  } catch {
    return null;
  }
  if (typeof parsed?.itemId !== 'string' || !Number.isFinite(parsed?.createdAtMs)) return null;
  const ageMs = Date.now() - parsed.createdAtMs;
  if (ageMs > 60_000 || ageMs < -5_000) return null;
  const item = followupStore.list().items.find((it) => it.id === parsed.itemId && it.status === 'open');
  if (!item) return null;

  const normalize = (value) => value.normalize('NFKC').toLowerCase().replace(/[\p{P}\s]/gu, '');
  const requested = normalize(title);
  const saved = normalize(item.title);
  const [shorter, longer] = saved.length < requested.length ? [saved, requested] : [requested, saved];
  if (!shorter || (shorter !== longer && (shorter.length < 6 || !longer.includes(shorter)))) return null;
  try {
    rmSync(markerPath, { force: true });
  } catch {}
  return item;
}

/**
 * Create a stateless JSON-RPC 2.0 MCP message handler backed by followupStore.
 */
export function createMemoMcpHandler({ followupStore, version = readVersion() } = {}) {
  function runTool(name, args = {}) {
    if (name === 'memo_add') {
      const title = typeof args.title === 'string' ? args.title.trim() : '';
      if (!title) return toolError('`title` is required.');
      const conversationId = typeof args.conversationId === 'string' ? args.conversationId.trim() : '';
      const existing = consumePendingHookMemo(followupStore, conversationId, title);
      if (existing) {
        return toolText(`Already in Memo (deduplicated): [${existing.id}] "${existing.title}"`);
      }
      const res = followupStore.add({
        title,
        note: typeof args.note === 'string' ? args.note : '',
        conversationId,
        conversationTitle: typeof args.conversationTitle === 'string' ? args.conversationTitle : '',
        source: 'agent',
      });
      const verb = res.deduplicated ? 'Already in Memo (deduplicated)' : 'Saved to Memo';
      return toolText(`${verb}: [${res.item.id}] "${res.item.title}"`);
    }

    if (name === 'memo_list') {
      const status = args.status === 'done' || args.status === 'all' ? args.status : 'open';
      const limit = Math.max(1, Math.min(100, Number.parseInt(args.limit ?? 25, 10) || 25));
      const list = followupStore.list();
      const filtered = list.items
        .filter((it) => (status === 'all' ? true : status === 'done' ? it.status === 'done' : it.status !== 'done'))
        .slice(0, limit);
      if (filtered.length === 0) return toolText(`No ${status} memo items.`);
      const lines = filtered.map((it) => {
        const mark = it.status === 'done' ? 'x' : ' ';
        const note = it.note ? ` | note: ${it.note}` : '';
        const chat = it.conversationTitle || it.conversationId ? ` | chat: ${it.conversationTitle || it.conversationId}` : '';
        return `- [${mark}] ${it.title} (id=${it.id}, source=${it.source}${chat}${note})`;
      });
      return toolText(lines.join('\n'));
    }

    if (name === 'memo_update') {
      const id = typeof args.id === 'string' ? args.id.trim() : '';
      if (!id) return toolError('`id` is required.');
      const patch = {};
      if (typeof args.title === 'string') patch.title = args.title;
      if (typeof args.note === 'string') patch.note = args.note;
      const res = followupStore.update(id, patch);
      if (!res.updated) return toolError(`Memo item not found: ${id}`);
      return toolText(`Updated memo [${res.item.id}]: "${res.item.title}"`);
    }

    if (name === 'memo_toggle') {
      const id = typeof args.id === 'string' ? args.id.trim() : '';
      if (!id) return toolError('`id` is required.');
      const res = followupStore.toggle(id);
      if (!res.updated) return toolError(`Memo item not found: ${id}`);
      return toolText(`Toggled [${res.item.id}] "${res.item.title}" -> ${res.item.status}`);
    }

    return toolError(`Unknown tool: ${name}`);
  }

  return async function handleMcpMessage(msg) {
    if (!msg || typeof msg !== 'object') return null;
    const id = msg.id;
    const method = String(msg.method || '');

    // JSON-RPC notifications omit `id` and expect no reply.
    if (id === undefined || id === null) {
      return null;
    }

    const respond = (result) => ({ jsonrpc: '2.0', id, result });
    const fail = (code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });

    if (method === 'initialize') {
      const reqVer = String(msg.params?.protocolVersion || '');
      const protocolVersion = SUPPORTED_PROTOCOLS.includes(reqVer) ? reqVer : SUPPORTED_PROTOCOLS[1];
      return respond({
        protocolVersion,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'agy-companion-memo', version },
      });
    }

    if (method === 'ping') {
      return respond({});
    }

    if (method === 'tools/list') {
      return respond({ tools: TOOLS });
    }

    if (method === 'tools/call') {
      try {
        const params = msg.params && typeof msg.params === 'object' ? msg.params : {};
        return respond(runTool(String(params.name || ''), params.arguments || {}));
      } catch (err) {
        return respond(toolError(err?.message || 'Tool execution failed'));
      }
    }

    return fail(-32601, `Method not found: ${method}`);
  };
}

export function startStdioServer() {
  const followupStore = createFollowupStore(getPluginDataDir());
  const handleMessage = createMemoMcpHandler({ followupStore });
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });

  rl.on('line', async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }) + '\n');
      return;
    }
    const reply = await handleMessage(parsed);
    if (reply) {
      process.stdout.write(JSON.stringify(reply) + '\n');
    }
  });
}

function canonicalPath(filePath) {
  try {
    return realpathSync(filePath);
  } catch {
    return resolve(filePath);
  }
}

const isMain = (() => {
  if (!process.argv[1]) return false;
  return canonicalPath(process.argv[1]) === canonicalPath(fileURLToPath(import.meta.url));
})();

if (isMain) {
  startStdioServer();
}
