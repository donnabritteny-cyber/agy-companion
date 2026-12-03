import { mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getPluginDataDir } from '../src/host/paths.mjs';

/**
 * Resolve persistent plugin data directory for hook markers.
 */
export function resolveHookDataDir(env = process.env) {
  const custom = typeof env?.PLUGIN_DATA === 'string' ? env.PLUGIN_DATA.trim() : '';
  return custom || getPluginDataDir({ env });
}

/**
 * Persist an atomic turn-finished marker for the companion daemon watcher.
 */
export function recordTurnFinished(input = {}, dataDir = resolveHookDataDir(), now = Date.now()) {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const finishedAtMs = Number.isFinite(now) ? now : Date.now();
  const payload = {
    finishedAtMs,
    conversationId: String(input?.conversationId || ''),
    terminationReason: String(input?.terminationReason || ''),
    fullyIdle: input?.fullyIdle !== false,
  };
  const tmpPath = join(dataDir, `.turn-finished.${process.pid}.${finishedAtMs}.tmp`);
  const targetPath = join(dataDir, 'turn-finished.json');
  writeFileSync(tmpPath, JSON.stringify(payload), { mode: 0o600 });
  renameSync(tmpPath, targetPath);
  return {};
}

function isMain() {
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMain()) {
  try {
    let input = {};
    try {
      input = JSON.parse(readFileSync(0, 'utf8'));
    } catch {}
    recordTurnFinished(input);
  } catch {}
  process.stdout.write('{}\n');
}
