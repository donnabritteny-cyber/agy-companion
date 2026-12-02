import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createCredentialVault } from './credential-vault.mjs';
import { getAppStoragePath } from './paths.mjs';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PENDING_SWITCH_TTL_MS = 5 * 60 * 1000;
const AVATAR_DATA_RE = /^data:image\/(?:jpeg|jpg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/;

function clone(value) {
  return structuredClone(value);
}

function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

function emailMatches(actualEmail, expectedEmail) {
  const actual = normalizeEmail(actualEmail);
  const expected = normalizeEmail(expectedEmail);
  if (!actual || !expected) return true;
  return actual === expected;
}

function sanitizeAvatarUrl(url) {
  const value = String(url || '').trim();
  if (!value || value.length > 49152) return '';
  if (AVATAR_DATA_RE.test(value)) return value;
  try {
    const parsed = new URL(value);
    if (parsed.protocol === 'https:') return value;
  } catch {}
  return '';
}

function sanitizeGroups(groups) {
  if (!Array.isArray(groups)) return [];
  return groups
    .filter((g) => g && typeof g.displayName === 'string')
    .map((g) => ({
      displayName: g.displayName,
      buckets: Array.isArray(g.buckets)
        ? g.buckets
            .filter((b) => b && b.disabled !== true)
            .map((b) => {
              const remainingFraction =
                typeof b.remainingFraction === 'number' && Number.isFinite(b.remainingFraction)
                  ? Math.max(0, Math.min(1, b.remainingFraction))
                  : null;
              const rawResetMs = Number.isFinite(b.resetTimeMs) ? b.resetTimeMs : null;
              const resetTimeMs =
                remainingFraction != null && remainingFraction >= 1 && b.description === '' ? null : rawResetMs;
              return {
                bucketId: String(b.bucketId || ''),
                window: b.window === 'weekly' || /weekly|7d|week/i.test(b.bucketId || '') ? 'weekly' : '5h',
                remainingFraction,
                resetTimeMs,
              };
            })
        : [],
    }));
}

function sanitizePendingSwitch(value) {
  if (!value || typeof value !== 'object') return null;
  if (typeof value.targetId !== 'string' || typeof value.targetEmail !== 'string' || !Number.isFinite(value.atMs)) {
    return null;
  }
  return { targetId: value.targetId, targetEmail: value.targetEmail, atMs: value.atMs };
}

/**
 * Create manual multi-account registry storing metadata in accounts.json
 * and delegating secrets to Keychain via CredentialVault.
 */
export function createAccountsStore(
  directory,
  {
    now = () => Date.now(),
    vault = createCredentialVault(),
    relaunch = null,
    appStoragePath = getAppStoragePath(),
  } = {},
) {
  const filePath = join(directory, 'accounts.json');

  function readOnboardingState() {
    if (!appStoragePath) return null;
    try {
      if (!existsSync(appStoragePath)) return null;
      const parsed = JSON.parse(readFileSync(appStoragePath, 'utf8'));
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
      const rawEmail = parsed['agy.onboarding.lastLoginUsername'] ?? '';
      const rawTos = parsed['agy.onboarding.lastLoginIsGcpTos'];
      const email = normalizeEmail(rawEmail);
      const isGcpTos = rawTos === 'true' || rawTos === true ? true : rawTos === 'false' || rawTos === false ? false : null;
      return { email, isGcpTos };
    } catch {
      return null;
    }
  }

  function writeState(state) {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const tmpPath = `${filePath}.${process.pid}.tmp`;
    writeFileSync(tmpPath, JSON.stringify(state, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
    renameSync(tmpPath, filePath);
  }

  function loadState() {
    try {
      if (existsSync(filePath)) {
        const parsed = JSON.parse(readFileSync(filePath, 'utf8'));
        if (parsed && typeof parsed === 'object' && Array.isArray(parsed.accounts)) {
          const accounts = parsed.accounts
            .filter((a) => a && typeof a.id === 'string' && typeof a.email === 'string')
            .map((a) => ({
              id: a.id,
              email: a.email,
              name: typeof a.name === 'string' ? a.name : '',
              avatarUrl: sanitizeAvatarUrl(a.avatarUrl),
              tier:
                a.tier && typeof a.tier === 'object'
                  ? { id: String(a.tier.id || ''), name: String(a.tier.name || '') }
                  : { id: '', name: '' },
              groups: sanitizeGroups(a.groups),
              hasCredential: a.hasCredential !== false,
              credHash: typeof a.credHash === 'string' ? a.credHash : '',
              onboardingAccepted: Boolean(a.onboardingAccepted),
              isGcpTos: typeof a.isGcpTos === 'boolean' ? a.isGcpTos : null,
              syncedAtMs: Number.isFinite(a.syncedAtMs) ? a.syncedAtMs : null,
              lastUsedAtMs: Number.isFinite(a.lastUsedAtMs) ? a.lastUsedAtMs : null,
            }));
          const activeId = accounts.some((a) => a.id === parsed.activeId) ? parsed.activeId : accounts[0]?.id || '';
          return {
            version: 1,
            activeId,
            pendingSwitch: sanitizePendingSwitch(parsed.pendingSwitch),
            accounts,
          };
        }
      }
    } catch {}
    return {
      version: 1,
      activeId: '',
      pendingSwitch: null,
      accounts: [],
    };
  }

  function vaultCapability() {
    if (typeof vault?.probe === 'function') return vault.probe();
    return { supported: Boolean(vault?.supported), reason: '' };
  }

  function snapshotResponse(state) {
    const cap = vaultCapability();
    return clone({
      activeId: state.activeId,
      accounts: state.accounts.map(({ credHash, ...rest }) => rest),
      vaultSupported: Boolean(cap.supported),
      ...(cap.reason ? { vaultReason: cap.reason } : {}),
    });
  }

  function readSavedInfo(accountId) {
    if (!vaultCapability().supported) return { exists: false, hash: '', email: '' };
    if (typeof vault.inspectSaved === 'function') {
      const info = vault.inspectSaved(accountId) || {};
      return {
        exists: Boolean(info.exists),
        hash: typeof info.hash === 'string' ? info.hash : '',
        email: normalizeEmail(info.email),
      };
    }
    return { exists: Boolean(vault.hasSaved?.(accountId)), hash: '', email: '' };
  }

  function readActiveInfo() {
    if (!vaultCapability().supported) return { exists: false, hash: '', email: '' };
    if (typeof vault.inspectActive === 'function') {
      const info = vault.inspectActive() || {};
      return {
        exists: Boolean(info.exists),
        hash: typeof info.hash === 'string' ? info.hash : '',
        email: normalizeEmail(info.email),
      };
    }
    return { exists: false, hash: '', email: '' };
  }

  function normalizeRelaunchResult(launched) {
    const manualRestartRequired = Boolean(launched?.manualRestartRequired) || launched?.scheduled === false;
    const relaunching = !manualRestartRequired;
    const relaunchReason = manualRestartRequired ? String(launched?.reason || 'relaunch-blocked') : '';
    const relaunchError = manualRestartRequired ? String(launched?.error || launched?.reason || '') : '';
    return { relaunching, manualRestartRequired, relaunchReason, relaunchError };
  }

  function runRelaunch(triggerRelaunch, options = undefined) {
    if (!triggerRelaunch || typeof relaunch !== 'function') {
      return { relaunching: false, manualRestartRequired: false, relaunchReason: '', relaunchError: '' };
    }
    try {
      const launched = options ? relaunch(options) : relaunch();
      if (launched && typeof launched.then === 'function') {
        return launched.then(
          (resolved) => normalizeRelaunchResult(resolved),
          (error) => ({
            relaunching: false,
            manualRestartRequired: true,
            relaunchReason: 'relaunch-failed',
            relaunchError: error?.message || '自动重启失败',
          }),
        );
      }
      return normalizeRelaunchResult(launched);
    } catch (error) {
      return {
        relaunching: false,
        manualRestartRequired: true,
        relaunchReason: 'relaunch-failed',
        relaunchError: error?.message || '自动重启失败',
      };
    }
  }

  function buildOnboardingSync(target) {
    const shouldSync = Boolean(
      target.onboardingAccepted || target.syncedAtMs != null || (Array.isArray(target.groups) && target.groups.length > 0),
    );
    return shouldSync
      ? { email: target.email, isGcpTos: typeof target.isGcpTos === 'boolean' ? target.isGcpTos : null }
      : null;
  }

  return {
    list() {
      return snapshotResponse(loadState());
    },

    syncActive({ email, name = '', avatarUrl = '', tier = null, groups = null } = {}) {
      const cleanEmail = String(email || '').trim();
      const state = loadState();
      if (!EMAIL_RE.test(cleanEmail)) return snapshotResponse(state);
      const ts = now();

      // Ignore sync events from the departing window while a switch relaunch is still in flight.
      if (state.pendingSwitch) {
        const expired = ts - state.pendingSwitch.atMs >= PENDING_SWITCH_TTL_MS;
        if (cleanEmail.toLowerCase() === state.pendingSwitch.targetEmail.toLowerCase()) {
          state.pendingSwitch = null;
        } else if (!expired) {
          return snapshotResponse(state);
        } else {
          state.pendingSwitch = null;
        }
      }

      // Guard against Keychain/UI drift so a stale in-process TokenSource never clobbers another account's slot.
      const cap = vaultCapability();
      if (cap.supported) {
        const activeInfo = readActiveInfo();
        if (activeInfo.exists && activeInfo.email && !emailMatches(activeInfo.email, cleanEmail)) {
          return clone({
            ...snapshotResponse(state),
            credentialMismatch: {
              uiEmail: cleanEmail,
              credentialEmail: activeInfo.email,
            },
          });
        }
      }

      const preSnapshot = snapshotResponse(state);
      const cleanGroups = sanitizeGroups(groups);
      let target = state.accounts.find((a) => a.email.toLowerCase() === cleanEmail.toLowerCase());
      if (!target) {
        target = {
          id: `acct-${randomUUID().slice(0, 8)}`,
          email: cleanEmail,
          name: String(name || '').trim() || cleanEmail.split('@')[0],
          avatarUrl: sanitizeAvatarUrl(avatarUrl),
          tier: tier ? { id: String(tier.id || ''), name: String(tier.name || '') } : { id: '', name: '' },
          groups: cleanGroups,
          hasCredential: false,
          credHash: '',
          onboardingAccepted: false,
          isGcpTos: null,
          syncedAtMs: cleanGroups.length > 0 ? ts : null,
          lastUsedAtMs: ts,
        };
        state.accounts.push(target);
      } else {
        if (typeof name === 'string' && name.trim()) target.name = name.trim();
        const cleanAvatar = sanitizeAvatarUrl(avatarUrl);
        if (cleanAvatar) target.avatarUrl = cleanAvatar;
        if (tier && (tier.id || tier.name)) target.tier = { id: String(tier.id || ''), name: String(tier.name || '') };
        if (cleanGroups.length > 0) {
          target.groups = cleanGroups;
          target.syncedAtMs = ts;
        }
        target.lastUsedAtMs = ts;
      }

      const obState = readOnboardingState();
      if (obState && obState.email && obState.email === normalizeEmail(target.email)) {
        target.onboardingAccepted = true;
        if (typeof obState.isGcpTos === 'boolean') target.isGcpTos = obState.isGcpTos;
      } else if (cleanGroups.length > 0) {
        target.onboardingAccepted = true;
      }

      state.activeId = target.id;
      if (cap.supported) {
        const saved = vault.saveActiveTo(target.id, { expectedEmail: target.email });
        if (saved?.mismatch) {
          return clone({
            ...preSnapshot,
            credentialMismatch: {
              uiEmail: cleanEmail,
              credentialEmail: normalizeEmail(saved.actualEmail),
            },
          });
        }
        if (saved?.ok) {
          target.hasCredential = true;
          const savedHash = typeof saved.hash === 'string' ? saved.hash : '';
          if (savedHash) {
            target.credHash = savedHash;
            // Invalidate any stale duplicate hash on other slots so we never think two accounts hold distinct keys.
            for (const other of state.accounts) {
              if (other.id === target.id) continue;
              let otherHash = other.credHash;
              if (!otherHash && other.hasCredential) {
                const info = readSavedInfo(other.id);
                if (!info.exists || (info.email && !emailMatches(info.email, other.email))) {
                  other.hasCredential = false;
                  other.credHash = '';
                  continue;
                }
                otherHash = info.hash;
                if (otherHash) other.credHash = otherHash;
              }
              if (otherHash && otherHash === savedHash) {
                other.hasCredential = false;
                other.credHash = '';
              }
            }
          }
        }
      }

      writeState(state);
      return snapshotResponse(state);
    },

    prepareAdd() {
      const state = loadState();
      const active = state.accounts.find((a) => a.id === state.activeId);
      const ts = now();
      const hasPendingSwitch = Boolean(state.pendingSwitch && ts - state.pendingSwitch.atMs < PENDING_SWITCH_TTL_MS);
      state.pendingSwitch = null;

      const cap = vaultCapability();
      if (!cap.supported) {
        throw new Error(cap.reason || '当前仅支持 macOS 钥匙串切换');
      }

      const prevActiveInfo = readActiveInfo();
      let prevCredHash = prevActiveInfo.hash || '';
      let backedUpId = '';

      if (active && !hasPendingSwitch) {
        const saved = vault.saveActiveTo(active.id, { expectedEmail: active.email });
        if (saved?.mismatch) {
          const ownerAcct = saved.actualEmail
            ? state.accounts.find((a) => normalizeEmail(a.email) === normalizeEmail(saved.actualEmail))
            : null;
          if (ownerAcct) {
            const ownerBackup = vault.saveActiveTo(ownerAcct.id, { expectedEmail: ownerAcct.email });
            if (ownerBackup?.ok) {
              ownerAcct.hasCredential = true;
              if (typeof ownerBackup.hash === 'string' && ownerBackup.hash) {
                ownerAcct.credHash = ownerBackup.hash;
                prevCredHash = ownerBackup.hash;
              }
              backedUpId = ownerAcct.id;
            }
          }
        } else if (!saved?.ok || !vault.hasSaved(active.id)) {
          const detail = typeof saved?.error === 'string' && saved.error.trim() ? `（${saved.error.trim()}）` : '';
          throw new Error(`无法保存当前账号凭证${detail}，已取消添加操作以保护当前登录`);
        } else {
          active.hasCredential = true;
          if (typeof saved.hash === 'string' && saved.hash) {
            active.credHash = saved.hash;
            prevCredHash = saved.hash;
          }
          backedUpId = active.id;
        }
      }

      writeState(state);
      return clone({
        ok: true,
        backedUpId,
        prevCredHash,
        ...snapshotResponse(state),
      });
    },

    completeAdd({ email = '', prevEmail = '', prevCredHash = '', triggerRelaunch = true } = {}) {
      const state = loadState();
      const cleanEmail = String(email || '').trim();
      const normEmail = normalizeEmail(cleanEmail);
      const normPrevEmail = normalizeEmail(prevEmail);
      const ts = now();
      const cap = vaultCapability();
      let activeInfo = cap.supported ? readActiveInfo() : { exists: false, hash: '', email: '' };

      const uiUnchanged = Boolean(normPrevEmail && normEmail && normEmail === normPrevEmail);
      const keyringUnchanged = Boolean(
        prevCredHash && activeInfo.exists && activeInfo.hash && activeInfo.hash === prevCredHash,
      );

      if (uiUnchanged && keyringUnchanged) {
        const existing = state.accounts.find((a) => normalizeEmail(a.email) === normEmail) || null;
        return clone({
          ok: true,
          relaunching: false,
          manualRestartRequired: false,
          ...(existing ? { account: existing } : {}),
          ...snapshotResponse(state),
        });
      }

      // Support slow-Redux updates where OAuth already wrote the new account into Keychain before UI updated.
      const keyringChanged = !prevCredHash || Boolean(activeInfo.hash && activeInfo.hash !== prevCredHash);
      const keyringAheadOfUi = Boolean(
        cap.supported &&
          activeInfo.exists &&
          activeInfo.email &&
          keyringChanged &&
          (!normEmail || uiUnchanged) &&
          (!normPrevEmail || activeInfo.email !== normPrevEmail),
      );
      const effectiveEmail = keyringAheadOfUi ? activeInfo.email : normEmail;
      let target = effectiveEmail
        ? state.accounts.find((a) => normalizeEmail(a.email) === effectiveEmail)
        : state.accounts.find((a) => a.id === state.activeId);

      if (
        !target &&
        effectiveEmail &&
        EMAIL_RE.test(effectiveEmail) &&
        cap.supported &&
        activeInfo.exists &&
        emailMatches(activeInfo.email, effectiveEmail)
      ) {
        const displayEmail = keyringAheadOfUi ? activeInfo.email : cleanEmail;
        target = {
          id: `acct-${randomUUID().slice(0, 8)}`,
          email: displayEmail,
          name: displayEmail.split('@')[0],
          avatarUrl: '',
          tier: { id: '', name: '' },
          groups: [],
          hasCredential: false,
          credHash: '',
          onboardingAccepted: false,
          isGcpTos: null,
          syncedAtMs: null,
          lastUsedAtMs: ts,
        };
        state.accounts.push(target);
      }

      if (!target) {
        return clone({
          ok: true,
          relaunching: false,
          manualRestartRequired: false,
          ...snapshotResponse(state),
        });
      }

      let targetSaved = cap.supported ? readSavedInfo(target.id) : { exists: false, hash: '', email: '' };

      if (cap.supported && activeInfo.exists && activeInfo.email && !emailMatches(activeInfo.email, target.email)) {
        if (targetSaved.exists && emailMatches(targetSaved.email, target.email)) {
          const restored = vault.restoreToActive(target.id, { expectedEmail: target.email });
          if (!restored?.ok) {
            throw new Error(restored?.error || '恢复新账号凭据失败，请重试');
          }
          activeInfo = {
            exists: true,
            hash: restored.hash || targetSaved.hash,
            email: normalizeEmail(target.email),
          };
        } else {
          throw new Error(
            `系统凭据仍指向 ${activeInfo.email}，未检测到 ${target.email} 的有效凭据，请先重启 Antigravity 后再重新登录`,
          );
        }
      } else if (cap.supported && activeInfo.exists && emailMatches(activeInfo.email, target.email)) {
        if (!targetSaved.exists || (activeInfo.hash && targetSaved.hash !== activeInfo.hash)) {
          const saved = vault.saveActiveTo(target.id, { expectedEmail: target.email });
          if (saved?.ok) {
            target.hasCredential = true;
            if (typeof saved.hash === 'string' && saved.hash) {
              target.credHash = saved.hash;
              for (const other of state.accounts) {
                if (other.id !== target.id && other.credHash && other.credHash === saved.hash) {
                  other.hasCredential = false;
                  other.credHash = '';
                }
              }
            }
            targetSaved = {
              exists: true,
              hash: target.credHash,
              email: normalizeEmail(saved.email || activeInfo.email),
            };
          }
        }
      }

      const currentHash = activeInfo.hash || targetSaved.hash || target.credHash || '';
      const targetEmail = normalizeEmail(target.email);
      const accountChanged = Boolean(normPrevEmail && targetEmail && normPrevEmail !== targetEmail);
      const tokenRotated = Boolean(normPrevEmail && prevCredHash && currentHash && prevCredHash !== currentHash);
      const needsRelaunch = accountChanged || tokenRotated;

      if (!needsRelaunch) {
        writeState(state);
        return clone({
          ok: true,
          relaunching: false,
          manualRestartRequired: false,
          account: target,
          ...snapshotResponse(state),
        });
      }

      // Relaunch cleanly so language_server drops the old in-memory TokenSource before background refresh overwrites Keychain.
      target.lastUsedAtMs = ts;
      state.activeId = target.id;
      state.pendingSwitch = { targetId: target.id, targetEmail: target.email, atMs: ts };
      writeState(state);

      const onboardingSync = buildOnboardingSync(target);
      const finish = ({ relaunching, manualRestartRequired, relaunchReason, relaunchError }) =>
        clone({
          ok: true,
          accountChanged: true,
          relaunching,
          manualRestartRequired,
          ...(manualRestartRequired ? { relaunchReason } : {}),
          ...(relaunchError ? { relaunchError } : {}),
          account: target,
          ...snapshotResponse(state),
        });

      const relaunchOutcome = runRelaunch(triggerRelaunch, onboardingSync ? { onboardingSync } : undefined);
      return relaunchOutcome && typeof relaunchOutcome.then === 'function'
        ? relaunchOutcome.then(finish)
        : finish(relaunchOutcome);
    },

    switchAccount(accountId, { triggerRelaunch = true } = {}) {
      const state = loadState();
      const target = state.accounts.find((a) => a.id === accountId);
      if (!target) throw new Error('账号不存在');
      if (target.id === state.activeId && !state.pendingSwitch) {
        return clone({ ok: true, unchanged: true, account: target, ...snapshotResponse(state) });
      }

      const ts = now();
      const cap = vaultCapability();
      if (!cap.supported) throw new Error(cap.reason || '当前仅支持 macOS 钥匙串切换');

      const current = state.accounts.find((a) => a.id === state.activeId);
      const hasLivePendingSwitch = Boolean(state.pendingSwitch && ts - state.pendingSwitch.atMs < PENDING_SWITCH_TTL_MS);
      if (current && current.id !== target.id && !hasLivePendingSwitch) {
        const backup = vault.saveActiveTo(current.id, { expectedEmail: current.email });
        if (backup?.ok) {
          current.hasCredential = true;
          if (typeof backup.hash === 'string' && backup.hash) current.credHash = backup.hash;
        } else if (backup?.mismatch && backup.actualEmail) {
          const ownerAcct = state.accounts.find(
            (a) => a.id !== target.id && normalizeEmail(a.email) === normalizeEmail(backup.actualEmail),
          );
          if (ownerAcct) {
            const ownerBackup = vault.saveActiveTo(ownerAcct.id, { expectedEmail: ownerAcct.email });
            if (ownerBackup?.ok) {
              ownerAcct.hasCredential = true;
              if (typeof ownerBackup.hash === 'string' && ownerBackup.hash) ownerAcct.credHash = ownerBackup.hash;
            }
          }
        }
      }

      const targetInfo = readSavedInfo(target.id);
      if (!targetInfo.exists) {
        target.hasCredential = false;
        target.credHash = '';
        writeState(state);
        throw new Error('该账号凭据已失效，请点击“添加账号”重新登录');
      }
      if (targetInfo.email && !emailMatches(targetInfo.email, target.email)) {
        target.hasCredential = false;
        target.credHash = '';
        writeState(state);
        throw new Error(`该账号本地凭据属于 ${targetInfo.email}，请点击“添加账号”重新登录`);
      }
      if (current && current.id !== target.id && current.credHash && targetInfo.hash && targetInfo.hash === current.credHash) {
        target.hasCredential = false;
        target.credHash = '';
        writeState(state);
        throw new Error('该账号凭据与当前账号重复，请点击“添加账号”重新登录');
      }

      const restored = vault.restoreToActive(target.id, { expectedEmail: target.email });
      if (!restored?.ok) {
        if (restored?.mismatch) {
          target.hasCredential = false;
          target.credHash = '';
          writeState(state);
          throw new Error('该账号凭据已失效，请点击“添加账号”重新登录');
        }
        throw new Error(restored?.error || '写入目标账号凭据失败，请重试');
      }

      target.hasCredential = true;
      if (typeof restored.hash === 'string' && restored.hash) target.credHash = restored.hash;
      target.lastUsedAtMs = ts;
      state.activeId = target.id;
      state.pendingSwitch = { targetId: target.id, targetEmail: target.email, atMs: ts };
      writeState(state);

      const onboardingSync = buildOnboardingSync(target);
      const finish = ({ relaunching, manualRestartRequired, relaunchReason, relaunchError }) =>
        clone({
          ok: true,
          relaunching,
          manualRestartRequired,
          ...(manualRestartRequired ? { relaunchReason } : {}),
          ...(relaunchError ? { relaunchError } : {}),
          account: target,
          ...snapshotResponse(state),
        });

      const relaunchOutcome = runRelaunch(triggerRelaunch, onboardingSync ? { onboardingSync } : undefined);
      return relaunchOutcome && typeof relaunchOutcome.then === 'function'
        ? relaunchOutcome.then(finish)
        : finish(relaunchOutcome);
    },

    removeAccount(accountId) {
      const state = loadState();
      const index = state.accounts.findIndex((a) => a.id === accountId);
      if (index < 0) throw new Error('账号不存在');
      if (state.accounts[index].id === state.activeId) {
        throw new Error('请先切换到其他账号后再移除');
      }
      try {
        vault?.removeSaved?.(accountId);
      } catch {}
      state.accounts.splice(index, 1);
      writeState(state);
      return clone({
        ok: true,
        ...snapshotResponse(state),
      });
    },
  };
}
