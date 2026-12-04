import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

const ALLOWED_PLUGIN_FIELDS = new Set([
  'name',
  'displayName',
  'version',
  'description',
  'logo',
  'suggestedPrompts',
  'author',
  'homepage',
  'repository',
  'disabled',
]);

function walkFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '.git' || entry.name === 'node_modules') continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full));
    else out.push(full);
  }
  return out;
}

test('plugin.json and sidecar.json conform strictly to Antigravity schema', () => {
  const plugin = JSON.parse(readFileSync(join(ROOT, 'plugin.json'), 'utf8'));
  assert.equal(plugin.name, 'agy-companion');
  for (const key of Object.keys(plugin)) {
    assert.ok(ALLOWED_PLUGIN_FIELDS.has(key), `Unexpected top-level field in plugin.json: ${key}`);
  }
  assert.ok(existsSync(join(ROOT, plugin.logo)), 'plugin logo file must exist');

  const sidecar = JSON.parse(readFileSync(join(ROOT, 'sidecars', 'daemon', 'sidecar.json'), 'utf8'));
  assert.equal(sidecar.command, 'node');
  assert.deepEqual(sidecar.args, ['main.mjs']);
  assert.equal(sidecar.has_web_ui, false);

  const mcpCfg = JSON.parse(readFileSync(join(ROOT, 'mcp_config.json'), 'utf8'));
  const memoMcp = mcpCfg?.mcpServers?.['agy-companion-memo'];
  assert.equal(memoMcp?.command, 'node');
  assert.deepEqual(memoMcp?.args, ['${PLUGIN_ROOT}/src/host/memo-mcp-server.mjs']);
  assert.ok(existsSync(join(ROOT, 'src', 'host', 'memo-mcp-server.mjs')), 'MCP server script must exist');
  assert.ok(existsSync(join(ROOT, 'rules', 'AGENTS.md')), 'Global plugin AGENTS rule must exist');

  const hooks = JSON.parse(readFileSync(join(ROOT, 'hooks.json'), 'utf8'));
  assert.deepEqual(hooks, {
    'agy-companion-project-memory': {
      SessionStart: [{ type: 'command', command: 'node ./scripts/session-start.mjs', timeout: 3 }],
    },
    'agy-companion-memo-router': {
      PreInvocation: [{ type: 'command', command: 'node ./scripts/memo-pre-invocation.mjs', timeout: 18 }],
    },
    'agy-companion-turn-finished': {
      Stop: [{ type: 'command', command: 'node ./scripts/on-stop.mjs', timeout: 3 }],
    },
  });
  assert.ok(existsSync(join(ROOT, 'scripts', 'session-start.mjs')));
  assert.ok(existsSync(join(ROOT, 'scripts', 'memo-pre-invocation.mjs')));
  assert.ok(existsSync(join(ROOT, 'scripts', 'on-stop.mjs')));
});

test('open-source hygiene: no personal paths, personal emails, or legacy obsidian-prism tokens leaked', () => {
  const files = walkFiles(ROOT).filter((f) => !f.endsWith('manifest-and-hygiene.test.mjs'));
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    assert.equal(/\/Users\/[a-zA-Z0-9._-]+/.test(text), false, `Found hardcoded macOS user path in ${file}`);
    assert.equal(/C:\\\\Users\\\\/i.test(text), false, `Found hardcoded Windows user path in ${file}`);
    assert.equal(/@gmail\.com/i.test(text), false, `Found personal gmail address in ${file}`);
    // Legacy obsidian-prism CSS/global identifiers must not leak into agy-companion
    // (allow only explicit read-only coexistence/theme selectors).
    const stripped = text
      .replaceAll('ag-prism-sidebar-profile-card', '')
      .replaceAll('ag-cs-conv-aura-host', '')
      .replaceAll('data-ag-cs-theme', '')
      .replaceAll('data-ag-cs-lang', '')
      .replaceAll('data-ag-cs-sidebar-compact', '')
      .replaceAll('data-ag-cs-sidebar-collapsed', '')
      .replaceAll('data-ag-cs-sidebar', '');
    assert.equal(/\bag-cs-|\bag-prism-|__agPrism/.test(stripped), false, `Found legacy prism identifier in ${file}`);
  }
});
