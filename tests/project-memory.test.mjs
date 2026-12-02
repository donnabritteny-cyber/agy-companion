import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';
import { createProjectMemory, listProjectDirectories, MEMORY_MAX_BYTES } from '../src/host/project-memory.mjs';
import { sessionStart } from '../scripts/session-start.mjs';
import { createRpcHandler } from '../sidecars/daemon/main.mjs';

const hook = fileURLToPath(new URL('../scripts/session-start.mjs', import.meta.url));

function setup(t) {
  const data = mkdtempSync(join(tmpdir(), 'agy-memory-'));
  t.after(() => rmSync(data, { recursive: true, force: true }));
  const a = join(data, 'one', 'project');
  const b = join(data, 'two', 'project');
  mkdirSync(a, { recursive: true });
  mkdirSync(b, { recursive: true });
  return { data, a, b, memory: createProjectMemory(data) };
}

test('project memory persists via RPC, isolates same-name workspaces, and can clear summaries', async (t) => {
  const { data, a, b, memory } = setup(t);
  const rpc = createRpcHandler({ projectMemory: memory });
  const query = (method, path, summary) => rpc({ method, params: { path, summary } });
  const saved = await query('memory.save', a, '  保持零运行时依赖。  ');
  assert.equal(saved.memory.summary, '保持零运行时依赖。');
  assert.equal((await query('memory.get', b)).memory.summary, '');
  assert.deepEqual(createProjectMemory(data).get(a), saved.memory);
  await assert.rejects(query('memory.get', './project'), /memory.invalidDirectory/);
  await assert.rejects(query('memory.get', join(a, 'missing')), /memory.invalidDirectory/);

  const alias = join(data, 'alias');
  symlinkSync(a, alias, 'junction');
  assert.deepEqual((await query('memory.get', alias)).memory, saved.memory);
  assert.equal(memory.startupSummary([a, alias]), saved.memory.summary);
  await query('memory.save', alias, ' ');
  assert.deepEqual(sessionStart({ workspacePaths: [a] }, memory), {});
});

test('startup only emits a single matching summary within the local byte budget', (t) => {
  const { data, a, b, memory } = setup(t);
  const maximum = '简'.repeat(MEMORY_MAX_BYTES / 3);
  memory.save(a, maximum);
  memory.save(b, 'Different project.');
  assert.throws(() => memory.save(a, maximum + '字'), /memory.overLimit/);
  assert.throws(() => memory.save(a, '\uFDFA'.repeat(20)), /memory.overLimit/);
  assert.deepEqual(sessionStart({ workspacePaths: [a, b] }, memory), {});
  assert.deepEqual(sessionStart({ workspacePaths: [] }, memory), {});
  assert.deepEqual(sessionStart({ cwd: a }, memory), {});

  const run = (input) => {
    const res = spawnSync(process.execPath, [hook], {
      input, encoding: 'utf8', env: { ...process.env, AGY_COMPANION_DATA_DIR: data },
    });
    assert.equal(res.status, 0, res.stderr);
    return JSON.parse(res.stdout);
  };
  assert.deepEqual(run(JSON.stringify({ workspacePaths: [a], lastUserInput: 'ignored' })), {
    injectSteps: [{ userMessage: maximum }],
  });
  assert.deepEqual(run('invalid json'), {});
  for (const name of readdirSync(join(data, 'project-memory'))) {
    const file = join(data, 'project-memory', name, 'index.md');
    writeFileSync(file, maximum + '字');
  }
  assert.deepEqual(sessionStart({ workspacePaths: [a] }, memory), {});
});

test('a symlinked index cannot inject another project or arbitrary file', (t) => {
  const { data, a, b, memory } = setup(t);
  memory.save(a, 'one');
  const [key] = readdirSync(join(data, 'project-memory'));
  const index = join(data, 'project-memory', key, 'index.md');
  const unrelated = join(b, 'unrelated.md');
  writeFileSync(unrelated, 'Another project’s text');
  rmSync(index);
  symlinkSync(unrelated, index, 'file');
  assert.deepEqual(sessionStart({ workspacePaths: [a] }, memory), {});
});

test('project picker reads folder and Git folder entries from desktop project config', (t) => {
  const { data, a, b } = setup(t);
  const dir = join(data, 'projects');
  mkdirSync(dir);
  writeFileSync(join(dir, 'one.json'), JSON.stringify({
    name: 'One', projectResources: { resources: [{ folderUri: pathToFileURL(a).href }, { folderUri: 'https://example.invalid' }] },
  }));
  writeFileSync(join(dir, 'two.json'), JSON.stringify({
    name: 'Two', projectResources: { resources: [{ gitFolder: { folderUri: b } }] },
  }));
  writeFileSync(join(dir, 'bad.json'), '{');
  assert.deepEqual(listProjectDirectories(data), [
    { name: 'One', path: realpathSync(a) }, { name: 'Two', path: realpathSync(b) },
  ]);
});
