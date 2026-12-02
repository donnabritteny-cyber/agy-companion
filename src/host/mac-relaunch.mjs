import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';

const SAFE_EMAIL_RE = /^[^\s@"'`\\;|$<>]{1,120}@[^\s@"'`\\;|$<>]{1,120}\.[^\s@"'`\\;|$<>]{1,63}$/;
const SCRUB_ENV_EXACT = new Set([
  'ELECTRON_RUN_AS_NODE',
  'NODE_OPTIONS',
  'ANTIGRAVITY_LS_ADDRESS',
  'ANTIGRAVITY_CSRF_TOKEN',
  'ANTIGRAVITY_AGENTAPI_EXE',
]);

/**
 * Locate the installed Antigravity.app bundle path on macOS.
 */
export function resolveMacAntigravityApp({
  env = process.env,
  execPath = process.execPath,
  home = homedir(),
  exists = existsSync,
} = {}) {
  for (const seed of [env?.ANTIGRAVITY_AGENTAPI_EXE, execPath].filter(Boolean)) {
    for (let cur = dirname(seed); cur && cur !== dirname(cur); cur = dirname(cur)) {
      if (/Antigravity.*\.app$/i.test(basename(cur)) && exists(cur)) return cur;
    }
  }
  const candidates = ['/Applications/Antigravity.app', join(home, 'Applications', 'Antigravity.app')];
  for (const candidate of candidates) {
    if (exists(candidate)) return candidate;
  }
  return '';
}

/**
 * Validate onboarding email and GCP ToS flag before passing them into the detached relaunch script.
 */
export function sanitizeOnboardingSync(sync) {
  if (!sync || typeof sync !== 'object' || Array.isArray(sync)) return null;
  const email = String(sync.email || '').trim();
  if (!SAFE_EMAIL_RE.test(email)) return null;
  const isGcpTos = typeof sync.isGcpTos === 'boolean' ? sync.isGcpTos : null;
  return { email, isGcpTos };
}

/**
 * Strip Electron/sidecar runtime variables so the relaunched app starts in a clean environment.
 */
export function buildCleanEnv(baseEnv) {
  const clean = { ...(baseEnv || {}) };
  for (const key of Object.keys(clean)) {
    const upper = key.toUpperCase();
    if (SCRUB_ENV_EXACT.has(upper) || upper.startsWith('ANTIGRAVITY_SIDECAR_')) {
      delete clean[key];
    }
  }
  return clean;
}

/**
 * Terminate running Antigravity processes cleanly, update app_storage onboarding fields,
 * and relaunch Antigravity.app with `--remote-debugging-port=0` on macOS.
 */
export function scheduleMacRelaunch({
  appPath = '',
  appStoragePath = '',
  onboardingSync = null,
  platform = process.platform,
  execPath = process.execPath,
  env = process.env,
  home = homedir(),
  exists = existsSync,
  spawnProcess = spawn,
} = {}) {
  if (platform !== 'darwin') {
    return { scheduled: false, manualRestartRequired: true, reason: 'unsupported-platform' };
  }

  const target = appPath || resolveMacAntigravityApp({ env, execPath, home, exists });
  if (!target || !exists(target)) {
    return { scheduled: false, manualRestartRequired: true, reason: 'app-not-found' };
  }

  const cleanOnboarding = sanitizeOnboardingSync(onboardingSync);
  const validStoragePath =
    typeof appStoragePath === 'string' && /^app_storage\.json$/i.test(basename(appStoragePath))
      ? appStoragePath
      : '';

  const onboardingEnv =
    cleanOnboarding && validStoragePath
      ? {
          AGY_CMP_ONBOARDING_STORAGE: validStoragePath,
          AGY_CMP_ONBOARDING_EMAIL: cleanOnboarding.email,
          AGY_CMP_ONBOARDING_GCP_TOS: cleanOnboarding.isGcpTos === null ? '' : String(cleanOnboarding.isGcpTos),
          AGY_CMP_NODE_BIN: execPath,
        }
      : {};

  const onboardingLines =
    cleanOnboarding && validStoragePath
      ? [
          'if [ -n "$AGY_CMP_ONBOARDING_STORAGE" ] && [ -n "$AGY_CMP_ONBOARDING_EMAIL" ] && [ -f "$AGY_CMP_ONBOARDING_STORAGE" ]; then ELECTRON_RUN_AS_NODE=1 "$AGY_CMP_NODE_BIN" -e "const fs=require(\'fs\'),p=process.env.AGY_CMP_ONBOARDING_STORAGE;try{const d=JSON.parse(fs.readFileSync(p,\'utf8\'));if(d&&typeof d===\'object\'&&!Array.isArray(d)){d[\'agy.onboarding.lastLoginUsername\']=process.env.AGY_CMP_ONBOARDING_EMAIL;if(process.env.AGY_CMP_ONBOARDING_GCP_TOS===\'true\'||process.env.AGY_CMP_ONBOARDING_GCP_TOS===\'false\')d[\'agy.onboarding.lastLoginIsGcpTos\']=process.env.AGY_CMP_ONBOARDING_GCP_TOS;fs.writeFileSync(p+\'.agy.tmp\',JSON.stringify(d,null,2),\'utf8\');fs.renameSync(p+\'.agy.tmp\',p);}}catch{}" >/dev/null 2>&1 || true; fi',
          'unset AGY_CMP_ONBOARDING_STORAGE AGY_CMP_ONBOARDING_EMAIL AGY_CMP_ONBOARDING_GCP_TOS AGY_CMP_NODE_BIN',
        ]
      : [];

  // Send SIGTERM via ps+kill instead of osascript `quit` to avoid macOS Automation permission dialogs,
  // then escalate lingering helpers to SIGKILL so the fresh launch avoids Electron's single-instance lock.
  const script = [
    "trap '' HUP TERM",
    'pids=$(/bin/ps -axo pid=,args= | /usr/bin/awk -v p="$AGY_CMP_RELAUNCH_TARGET/Contents/MacOS/" \'{ pid=$1; sub(/^ *[0-9]+ +/, ""); if (index($0, p) == 1) print pid }\')',
    'if [ -n "$pids" ]; then kill -TERM $pids >/dev/null 2>&1 || true; fi',
    'i=0; while [ $i -lt 25 ] && /bin/ps -axo args= | /usr/bin/awk -v p="$AGY_CMP_RELAUNCH_TARGET/Contents/MacOS/" \'{ sub(/^ +/, ""); if (index($0, p) == 1) found=1 } END { exit !found }\'; do sleep 0.3; i=$((i+1)); done',
    'pids=$(/bin/ps -axo pid=,args= | /usr/bin/awk -v p="$AGY_CMP_RELAUNCH_TARGET/Contents/MacOS/" \'{ pid=$1; sub(/^ *[0-9]+ +/, ""); if (index($0, p) == 1) print pid }\')',
    'if [ -n "$pids" ]; then kill -KILL $pids >/dev/null 2>&1 || true; i=0; while [ $i -lt 15 ] && /bin/ps -axo args= | /usr/bin/awk -v p="$AGY_CMP_RELAUNCH_TARGET/Contents/MacOS/" \'{ sub(/^ +/, ""); if (index($0, p) == 1) found=1 } END { exit !found }\'; do sleep 0.2; i=$((i+1)); done; fi',
    'sleep 0.6',
    ...onboardingLines,
    'target="$AGY_CMP_RELAUNCH_TARGET"; unset AGY_CMP_RELAUNCH_TARGET',
    '/usr/bin/open -n -a "$target" --args --remote-debugging-port=0 >/dev/null 2>&1',
  ].join('\n');

  const childEnv = {
    ...buildCleanEnv(env),
    AGY_CMP_RELAUNCH_TARGET: target,
    ...onboardingEnv,
  };

  try {
    const child = spawnProcess('sh', ['-c', script], {
      detached: true,
      stdio: 'ignore',
      env: childEnv,
    });
    child?.unref?.();
    return { scheduled: true, target };
  } catch (err) {
    return {
      scheduled: false,
      manualRestartRequired: true,
      reason: 'relaunch-failed',
      error: err?.message || '自动重启失败',
    };
  }
}
