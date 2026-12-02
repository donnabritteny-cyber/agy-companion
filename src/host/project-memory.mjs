import { createHash, randomUUID } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const MEMORY_MAX_BYTES = 384;

function projectPath(value) {
  if (typeof value !== 'string' || !isAbsolute(value)) throw new Error('memory.invalidDirectory');
  try {
    const path = realpathSync(value);
    if (statSync(path).isDirectory()) return path;
  } catch {}
  throw new Error('memory.invalidDirectory');
}

function summaryBytes(summary) {
  return Math.max(Buffer.byteLength(summary), Buffer.byteLength(summary.normalize('NFKC')));
}

export function listProjectDirectories(configDir = process.env.ANTIGRAVITY_CONFIG_DIR || join(homedir(), '.gemini', 'config')) {
  const directory = join(configDir, 'projects');
  const projects = new Map();
  let names;
  try {
    names = readdirSync(directory, { withFileTypes: true });
  } catch {
    return [];
  }
  for (const entry of names) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
    try {
      const project = JSON.parse(readFileSync(join(directory, entry.name), 'utf8'));
      const resources = project?.projectResources?.resources;
      if (!Array.isArray(resources)) continue;
      for (const resource of resources) {
        try {
          const uri = resource?.folderUri ?? resource?.gitFolder?.folderUri;
          const path = projectPath(isAbsolute(uri ?? '') ? uri : fileURLToPath(uri));
          const name = typeof project.name === 'string' ? project.name.trim() : '';
          projects.set(path, { path, name: name || basename(path) || path });
        } catch {}
      }
    } catch {}
  }
  return [...projects.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function createProjectMemory(dataDir) {
  const root = join(dataDir, 'project-memory');

  function indexPath(path) {
    const key = createHash('sha256').update(path).digest('hex');
    return join(root, key, 'index.md');
  }

  function resolvedIndex(file) {
    const parent = realpathSync(dirname(file));
    if (parent !== join(realpathSync(dataDir), 'project-memory', basename(dirname(file)))) {
      throw new Error('memory.invalidIndex');
    }
    return join(parent, basename(file));
  }

  function readSummary(file) {
    // Refuse symlinks and special files so the startup hook only reads its own index.
    file = resolvedIndex(file);
    if (!lstatSync(file).isFile()) throw new Error('memory.invalidIndex');
    const fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    try {
      const stat = fstatSync(fd);
      if (!stat.isFile()) throw new Error('memory.invalidIndex');
      const buffer = Buffer.alloc(MEMORY_MAX_BYTES + 1);
      const size = readSync(fd, buffer, 0, buffer.length, 0);
      if (size > MEMORY_MAX_BYTES) throw new Error('memory.overLimit');
      const summary = new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, size)).trim();
      if (summaryBytes(summary) > MEMORY_MAX_BYTES) throw new Error('memory.overLimit');
      return summary;
    } finally {
      closeSync(fd);
    }
  }

  function get(value) {
    const path = projectPath(value);
    let summary = '';
    try {
      summary = readSummary(indexPath(path));
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
    return { path, summary };
  }

  function save(value, text) {
    const path = projectPath(value);
    if (typeof text !== 'string') throw new Error('memory.invalidSummary');
    const summary = text.trim();
    if (summaryBytes(summary) > MEMORY_MAX_BYTES) throw new Error('memory.overLimit');
    const file = indexPath(path);
    mkdirSync(root, { recursive: true, mode: 0o700 });
    if (realpathSync(root) !== join(realpathSync(dataDir), 'project-memory')) throw new Error('memory.invalidIndex');
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    const target = resolvedIndex(file);
    const tmp = join(dirname(target), '.' + randomUUID() + '.tmp');
    try {
      writeFileSync(tmp, summary, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
      renameSync(tmp, target);
    } finally {
      rmSync(tmp, { force: true });
    }
    return { path, summary };
  }

  function startupSummary(workspacePaths) {
    if (!Array.isArray(workspacePaths) || workspacePaths.length === 0) return '';
    try {
      const paths = new Set(workspacePaths.map(projectPath));
      return paths.size === 1 ? get(paths.values().next().value).summary : '';
    } catch {
      return '';
    }
  }

  return { get, save, startupSummary };
}
