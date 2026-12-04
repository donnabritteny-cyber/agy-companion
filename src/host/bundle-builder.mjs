import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const RENDERER_MODULES = [
  'i18n.js',
  'profile-card.js',
  'followup-widget.js',
  'voice-orb.js',
  'pill-composer.js',
  'user-bubble.js',
  'bootstrap.js',
];

/**
 * Compile renderer assets into a single idempotent IIFE guarded by origin + top-window checks.
 */
export function buildRendererBundle({
  rootDir,
  origin,
  version = '0.1.0',
  initialState = {},
} = {}) {
  const rendererDir = join(rootDir, 'src', 'renderer');
  const cssText = readFileSync(join(rendererDir, 'styles.css'), 'utf8');
  const jsParts = RENDERER_MODULES.map((file) => {
    const body = readFileSync(join(rendererDir, file), 'utf8');
    return `// --- ${file} ---\n${body}`;
  });

  const hash = createHash('sha256')
    .update(version)
    .update('\0')
    .update(cssText)
    .update('\0')
    .update(jsParts.join('\n'))
    .digest('hex')
    .slice(0, 16);

  const bootPayload = {
    version,
    hash,
    cssText,
    initialState,
  };

  const script = `if (location.origin === ${JSON.stringify(origin)} && window === window.top && globalThis.__agCompanion?.hash !== ${JSON.stringify(hash)} && !globalThis.__agCompanionBootPending) {
  globalThis.__agCompanionBootPending = true;
  try {
    try { globalThis.__agCompanion?.dispose?.(); } catch {}
    globalThis.__agCompanionBootConfig = ${JSON.stringify(bootPayload)};
    (function (G) {
      ${jsParts.join('\n\n')}
    })(typeof globalThis !== 'undefined' ? globalThis : window);
  } catch (err) {
    console.error('[agy-companion] boot failed:', err);
  } finally {
    delete globalThis.__agCompanionBootPending;
  }
}`;

  return { hash, script };
}
