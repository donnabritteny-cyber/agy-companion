import { readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const rootDir = resolve(fileURLToPath(new URL('..', import.meta.url)));
const scanRoots = ['src', 'sidecars', 'scripts', 'tests'];
const targets = [];

function walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full);
    } else if (/\.(mjs|js)$/.test(entry.name)) {
      targets.push(full);
    }
  }
}

for (const sub of scanRoots) {
  const full = join(rootDir, sub);
  try {
    if (statSync(full).isDirectory()) walk(full);
  } catch {}
}

for (const file of targets) {
  execFileSync(process.execPath, ['--check', file], { stdio: 'inherit' });
}

console.log(`Syntax check passed for ${targets.length} JS/MJS files.`);
