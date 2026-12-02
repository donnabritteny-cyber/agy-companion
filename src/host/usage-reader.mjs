import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, join, resolve } from 'node:path';
import { getAppDataDir } from './paths.mjs';
import { decodeFields, decodeString, decodeTimestampMs, firstField, nestedFields } from './protobuf.mjs';

let DatabaseSync = null;
try {
  ({ DatabaseSync } =
    process.getBuiltinModule?.('node:sqlite') ||
    (typeof import.meta?.url === 'string' && import.meta.url.startsWith('file:')
      ? createRequire(import.meta.url)('node:sqlite')
      : {}));
} catch {
  DatabaseSync = null;
}

const VALID_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/;
const MAX_DB_CACHE_ENTRIES = 64;

/**
 * Decode a single `gen_metadata.data` protobuf payload into usage + model fields.
 */
export function decodeGeneration(bytes) {
  const generation = decodeFields(bytes);
  const chat = nestedFields(generation, 1); // CortexStepGeneratorMetadata.chat_model
  const plannerConfig = nestedFields(generation, 3); // CascadePlannerConfig
  const planExecute = nestedFields(plannerConfig, 60); // PlanExecuteConfig
  const usage = nestedFields(chat, 4); // ChatModelMetadata.usage

  const modelEnum = firstField(chat, 3, 0) || null;
  const executionModelEnum = firstField(planExecute, 1, 0) || null;
  const stepIndices = (generation.get(2) || []).flatMap((value) => {
    if (typeof value === 'number') return [value];
    const indices = [];
    let index = 0;
    let shift = 0;
    for (const byte of value) {
      index |= (byte & 127) << shift;
      if (byte & 128) {
        shift += 7;
      } else {
        indices.push(index);
        index = 0;
        shift = 0;
      }
    }
    return indices;
  });

  let requestId = '';
  for (const raw of chat.get(20) || []) {
    try {
      const entry = decodeFields(raw);
      if (decodeString(entry, 1) === 'request_id') {
        requestId = decodeString(entry, 2);
        break;
      }
    } catch {}
  }

  return {
    executionId: decodeString(generation, 4),
    error: decodeString(generation, 5),
    stepIndices,
    modelName: decodeString(chat, 21) || decodeString(chat, 19),
    modelEnum,
    executionModelEnum,
    role: executionModelEnum ? (modelEnum === executionModelEnum ? 'execution' : 'planner') : '',
    inputTokens: firstField(usage, 2, 0),
    outputTokens: firstField(usage, 3, 0),
    cacheReadTokens: firstField(usage, 5, 0),
    thinkingTokens: firstField(usage, 9, 0),
    responseTokens: firstField(usage, 10, 0),
    requestId,
  };
}

function statStamp(dbPath) {
  return [dbPath, `${dbPath}-wal`]
    .map((p) => {
      try {
        const st = statSync(p);
        return `${st.mtimeMs}:${st.size}`;
      } catch {
        return '';
      }
    })
    .join('|');
}

export function resolveUsageDataDirs(appDataDir, { includeCli = true, cliDataDir = '', env = process.env } = {}) {
  const primary = typeof appDataDir === 'string' && appDataDir.trim() ? resolve(appDataDir.trim()) : '';
  if (!primary) return [];
  const dirs = [primary];
  if (includeCli) {
    if (typeof cliDataDir === 'string' && cliDataDir.trim()) {
      dirs.push(resolve(cliDataDir.trim()));
    } else if (typeof env.ANTIGRAVITY_CLI_DATA_DIR === 'string' && env.ANTIGRAVITY_CLI_DATA_DIR.trim()) {
      dirs.push(resolve(env.ANTIGRAVITY_CLI_DATA_DIR.trim()));
    } else if (basename(primary).toLowerCase() === 'antigravity') {
      dirs.push(join(dirname(primary), 'antigravity-cli'));
    }
  }
  const seen = new Set();
  return dirs.filter((d) => {
    const key = process.platform === 'win32' ? d.toLowerCase() : d;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function readTranscriptFallbackEvents(appDataDir, conversationId, stampFallback) {
  const transcriptPath = join(appDataDir, 'brain', conversationId, '.system_generated', 'logs', 'transcript.jsonl');
  if (!existsSync(transcriptPath)) return [];
  let lines = [];
  try {
    lines = readFileSync(transcriptPath, 'utf8').split('\n').filter(Boolean);
  } catch {
    return [];
  }
  const events = [];
  let currentModel = '';
  for (let i = 0; i < lines.length; i++) {
    let step;
    try {
      step = JSON.parse(lines[i]);
    } catch {
      continue;
    }
    if (step.type === 'USER_INPUT' && typeof step.content === 'string') {
      const m = step.content.match(/changed setting `Model Selection` from .*? to ([^\n]+?)\./);
      if (m) currentModel = m[1].trim();
    }
    if (step.type !== 'PLANNER_RESPONSE') continue;
    const inputTokens = Math.max(0, Number(step.input_tokens) || 0);
    const cacheReadTokens = Math.max(0, Number(step.cache_read_tokens) || 0);
    const outputTokens = Math.max(0, Number(step.output_tokens) || 0);
    if (inputTokens + cacheReadTokens + outputTokens <= 0) continue;
    const ts = step.created_at ? Date.parse(step.created_at) : stampFallback;
    const timestampMs = Number.isFinite(ts) ? ts : null;
    events.push({
      id: `${conversationId}:step:${step.step_index ?? i}:${timestampMs ?? 0}`,
      conversationId,
      timestampMs,
      model: String(step.model || currentModel || '').trim(),
      role: '',
      inputTokens,
      cacheReadTokens,
      outputTokens,
    });
  }
  return events;
}

function readDbRequestEvents(dbPath, conversationId) {
  if (!DatabaseSync || !existsSync(dbPath)) return null;
  let db;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    db.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=1000;');
    const times = new Map();
    for (const row of db.prepare('SELECT idx, metadata FROM steps ORDER BY idx').all()) {
      try {
        const f = decodeFields(row.metadata);
        const createdMs = decodeTimestampMs(firstField(f, 1));
        if (Number.isFinite(createdMs)) times.set(row.idx, createdMs);
      } catch {
        // Skip incomplete step metadata row.
      }
    }

    const generations = [];
    for (const row of db.prepare('SELECT idx, data FROM gen_metadata ORDER BY idx').all()) {
      try {
        generations.push({ index: row.idx, ...decodeGeneration(row.data) });
      } catch {
        // Skip incomplete generation row.
      }
    }

    const knownExecutionEnum = generations.find((g) => g.executionModelEnum)?.executionModelEnum || null;
    const events = [];
    for (const g of generations) {
      if (!g.modelName && !g.outputTokens && !g.inputTokens && !g.cacheReadTokens) continue;
      const stepTimestamps = g.stepIndices.map((idx) => times.get(idx)).filter(Number.isFinite);
      const timestampMs = stepTimestamps.length ? Math.min(...stepTimestamps) : null;
      const role = g.role || (knownExecutionEnum && g.modelEnum ? (g.modelEnum === knownExecutionEnum ? 'execution' : 'planner') : '');
      const id = g.requestId || `${conversationId}:${g.executionId}:${g.index}:${timestampMs ?? 0}:${g.modelName}`;
      events.push({
        id,
        conversationId,
        timestampMs,
        model: g.modelName,
        role,
        inputTokens: Math.max(0, Number(g.inputTokens) || 0),
        cacheReadTokens: Math.max(0, Number(g.cacheReadTokens) || 0),
        outputTokens: Math.max(0, Number(g.outputTokens) || 0),
      });
    }
    return events;
  } catch {
    return null;
  } finally {
    try {
      db?.close();
    } catch {}
  }
}

export function createUsageReader({ appDataDir, includeCli = true, cliDataDir = '', env = process.env } = {}) {
  const fileCache = new Map();

  function readFileEvents(dataDir, conversationId, dbPath) {
    const stamp = statStamp(dbPath);
    const cached = fileCache.get(dbPath);
    if (cached && cached.stamp === stamp) {
      return cached.events;
    }
    let events = readDbRequestEvents(dbPath, conversationId);
    if (!events) {
      let fallbackMs = null;
      try {
        fallbackMs = statSync(dbPath).mtimeMs;
      } catch {}
      events = readTranscriptFallbackEvents(dataDir, conversationId, fallbackMs);
    }
    fileCache.set(dbPath, { stamp, events });
    if (fileCache.size > MAX_DB_CACHE_ENTRIES) {
      fileCache.delete(fileCache.keys().next().value);
    }
    return events;
  }

  /**
   * Collect deduplicated local generation events whose timestamp > `sinceMs`.
   * Performs zero background timers; scans only files modified after `sinceMs` (with small safety slack).
   */
  function collectUsageSince(sinceMs, opts = {}) {
    if (!Number.isFinite(sinceMs) || sinceMs <= 0) {
      return { events: [], scannedFiles: 0 };
    }
    const baseAppDir = opts.appDataDir || appDataDir || getAppDataDir({ env });
    const useCli = typeof opts.includeCli === 'boolean' ? opts.includeCli : includeCli;
    const dataDirs = resolveUsageDataDirs(baseAppDir, { includeCli: useCli, cliDataDir, env });
    const unique = new Map();
    let scannedFiles = 0;

    // 60s mtime slack handles WAL / clock edge cases safely while skipping old archives.
    const minMtimeMs = Math.max(0, sinceMs - 60000);

    for (const dir of dataDirs) {
      const convDir = join(dir, 'conversations');
      let files = [];
      try {
        files = readdirSync(convDir).filter((name) => name.endsWith('.db'));
      } catch {
        continue;
      }
      for (const file of files) {
        const conversationId = file.slice(0, -3);
        if (!VALID_ID_RE.test(conversationId)) continue;
        const dbPath = join(convDir, file);
        let newestMtime = 0;
        for (const candidate of [dbPath, `${dbPath}-wal`]) {
          try {
            const st = statSync(candidate);
            if (st.mtimeMs > newestMtime) newestMtime = st.mtimeMs;
          } catch {}
        }
        if (newestMtime > 0 && newestMtime < minMtimeMs) continue;

        scannedFiles++;
        const events = readFileEvents(dir, conversationId, dbPath);
        for (const ev of events) {
          if (!Number.isFinite(ev.timestampMs) || ev.timestampMs <= sinceMs) continue;
          if (!unique.has(ev.id)) {
            unique.set(ev.id, ev);
          }
        }
      }
    }

    return {
      events: Array.from(unique.values()),
      scannedFiles,
    };
  }

  function clearCache() {
    fileCache.clear();
  }

  return {
    collectUsageSince,
    clearCache,
  };
}
