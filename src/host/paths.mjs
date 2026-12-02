import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, posix, win32 } from 'node:path';

/**
 * Resolve the platform-specific Antigravity Electron userData directory.
 */
export function getAntigravityUserDataDir({
  platform = process.platform,
  env = process.env,
  home = homedir(),
} = {}) {
  if (typeof env.ANTIGRAVITY_USER_DATA_DIR === 'string' && env.ANTIGRAVITY_USER_DATA_DIR.trim()) {
    return env.ANTIGRAVITY_USER_DATA_DIR.trim();
  }
  const p = platform === 'win32' ? win32 : posix;
  if (platform === 'win32') {
    return p.join(env.APPDATA || p.join(home, 'AppData', 'Roaming'), 'Antigravity');
  }
  if (platform === 'darwin') {
    return p.join(home, 'Library', 'Application Support', 'Antigravity');
  }
  return p.join(env.XDG_CONFIG_HOME || p.join(home, '.config'), 'Antigravity');
}

/**
 * Resolve the Antigravity DevToolsActivePort file path.
 */
export function getDevToolsPortFile(options = {}) {
  const env = options.env || process.env;
  if (options.portFile) return options.portFile;
  if (typeof env.ANTIGRAVITY_CDP_PORT_FILE === 'string' && env.ANTIGRAVITY_CDP_PORT_FILE.trim()) {
    return env.ANTIGRAVITY_CDP_PORT_FILE.trim();
  }
  if (typeof env.AGY_BROWSER_ACTIVE_PORT_FILE === 'string' && env.AGY_BROWSER_ACTIVE_PORT_FILE.trim()) {
    return env.AGY_BROWSER_ACTIVE_PORT_FILE.trim();
  }
  const platform = options.platform || process.platform;
  const p = platform === 'win32' ? win32 : posix;
  return p.join(getAntigravityUserDataDir({ ...options, platform, env }), 'DevToolsActivePort');
}

/**
 * Resolve Antigravity app data root (conversations, brain, plugin_data).
 */
export function getAppDataDir({ env = process.env, home = homedir() } = {}) {
  if (typeof env.ANTIGRAVITY_APP_DATA_DIR === 'string' && env.ANTIGRAVITY_APP_DATA_DIR.trim()) {
    return env.ANTIGRAVITY_APP_DATA_DIR.trim();
  }
  return join(home, '.gemini', 'antigravity');
}

/**
 * Resolve persistent plugin data directory outside the git repo.
 */
export function getPluginDataDir({ env = process.env, home = homedir(), pluginName = 'agy-companion' } = {}) {
  if (typeof env.AGY_COMPANION_DATA_DIR === 'string' && env.AGY_COMPANION_DATA_DIR.trim()) {
    return env.AGY_COMPANION_DATA_DIR.trim();
  }
  return join(getAppDataDir({ env, home }), 'plugin_data', pluginName);
}

/**
 * Resolve Antigravity's Electron app_storage.json path used for onboarding state sync.
 */
export function getAppStoragePath(options = {}) {
  return join(getAntigravityUserDataDir(options), 'app_storage.json');
}

/**
 * Read Antigravity's onboarding storage to detect GCP Terms-of-Service logins.
 * Never throws; returns `true`, `false`, or `null` when unavailable.
 */
export function readOnboardingGcpFlag(options = {}) {
  const userDataDir = options.userDataDir || getAntigravityUserDataDir(options);
  const candidates = [
    join(userDataDir, 'app_storage.json'),
    join(userDataDir, 'storage.json'),
    join(userDataDir, 'User', 'globalStorage', 'storage.json'),
  ];
  for (const filePath of candidates) {
    try {
      if (!existsSync(filePath)) continue;
      const parsed = JSON.parse(readFileSync(filePath, 'utf8'));
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
      const rawTos = parsed['agy.onboarding.lastLoginIsGcpTos'] ?? parsed['jetski.onboarding.lastLoginIsGcpTos'];
      if (rawTos === true || rawTos === 'true') return true;
      if (rawTos === false || rawTos === 'false') return false;
    } catch {
      // Ignore malformed/locked storage files and continue checking fallbacks.
    }
  }
  return null;
}
