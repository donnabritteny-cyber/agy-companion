import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { getPluginDataDir } from '../src/host/paths.mjs';
import { createProjectMemory } from '../src/host/project-memory.mjs';

export function sessionStart(input, memory) {
  const summary = memory.startupSummary(input?.workspacePaths);
  return summary ? { injectSteps: [{ userMessage: summary }] } : {};
}

function isMain() {
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMain()) {
  let output = {};
  try {
    const input = JSON.parse(readFileSync(0, 'utf8'));
    output = sessionStart(input, createProjectMemory(getPluginDataDir()));
  } catch {}
  process.stdout.write(JSON.stringify(output) + '\n');
}
