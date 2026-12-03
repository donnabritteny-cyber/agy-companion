import { mkdirSync, readFileSync, realpathSync, watch } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAccountsStore } from '../../src/host/accounts-store.mjs';
import { startCdpBridge } from '../../src/host/cdp-bridge.mjs';
import { createCredentialVault } from '../../src/host/credential-vault.mjs';
import { createFollowupStore } from '../../src/host/followup-store.mjs';
import { scheduleMacRelaunch } from '../../src/host/mac-relaunch.mjs';
import { getAppDataDir, getAppStoragePath, getDevToolsPortFile, getPluginDataDir, readOnboardingGcpFlag } from '../../src/host/paths.mjs';
import { createProjectMemory, listProjectDirectories } from '../../src/host/project-memory.mjs';
import { createCompanionStore, normalizeAccountKey } from '../../src/host/store.mjs';
import { createUsageReader } from '../../src/host/usage-reader.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(__dirname, '..', '..');

function readPluginVersion() {
  try {
    const manifest = JSON.parse(readFileSync(resolve(ROOT_DIR, 'plugin.json'), 'utf8'));
    return String(manifest?.version || '0.1.0');
  } catch {
    return '0.1.0';
  }
}

export function createRpcHandler({
  store,
  usageReader,
  followupStore = null,
  projectMemory = null,
  accountsStore = null,
  readOnboarding = readOnboardingGcpFlag,
  appDataDir = getAppDataDir(),
} = {}) {
  function snapshotFor(accountKey) {
    const settings = store.getSettings();
    const cal = store.getAccountCalibration(accountKey);
    if (!cal) {
      return store.computeGcpSnapshot(accountKey, { events: [] }, settings);
    }
    const usage = usageReader.collectUsageSince(cal.calibratedAtMs, {
      appDataDir,
      includeCli: settings.includeCliUsage !== false,
    });
    return store.computeGcpSnapshot(accountKey, usage, settings);
  }

  return async function handleRpc(request) {
    const method = String(request?.method || '');
    const params = request?.params && typeof request.params === 'object' ? request.params : {};
    const accountKey = normalizeAccountKey(params.accountKey);

    if (projectMemory) {
      if (method === 'memory.projects') return { projects: listProjectDirectories() };
      if (method === 'memory.get') return { memory: projectMemory.get(params.path) };
      if (method === 'memory.save') return { memory: projectMemory.save(params.path, params.summary) };
    }

    if (method === 'state.get') {
      return {
        settings: store.getSettings(),
        onboardingIsGcpTos: readOnboarding(),
        gcpSnapshot: snapshotFor(accountKey),
        ...(followupStore ? { followups: followupStore.list() } : {}),
        ...(accountsStore ? { accounts: accountsStore.list() } : {}),
      };
    }

    if (accountsStore) {
      if (method === 'accounts.list') return accountsStore.list();
      if (method === 'accounts.syncActive') return accountsStore.syncActive(params.snapshot || params);
      if (method === 'accounts.prepareAdd') return accountsStore.prepareAdd();
      if (method === 'accounts.completeAdd') {
        return await accountsStore.completeAdd({
          email: params.email || '',
          prevEmail: params.prevEmail || '',
          prevCredHash: params.prevCredHash || '',
          triggerRelaunch: params.relaunch !== false,
        });
      }
      if (method === 'accounts.switch') {
        return await accountsStore.switchAccount(params.accountId, {
          triggerRelaunch: params.relaunch !== false,
        });
      }
      if (method === 'accounts.remove') return accountsStore.removeAccount(params.accountId);
    }

    if (method === 'settings.update') {
      const settings = store.updateSettings(params.patch || {});
      return {
        settings,
        onboardingIsGcpTos: readOnboarding(),
        gcpSnapshot: snapshotFor(accountKey),
      };
    }

    if (method === 'gcp.calibrate') {
      store.calibrateAccount(accountKey, params);
      return {
        settings: store.getSettings(),
        onboardingIsGcpTos: readOnboarding(),
        gcpSnapshot: snapshotFor(accountKey),
      };
    }

    if (method === 'gcp.syncUsage') {
      return {
        settings: store.getSettings(),
        onboardingIsGcpTos: readOnboarding(),
        gcpSnapshot: snapshotFor(accountKey),
      };
    }

    if (method === 'gcp.reset') {
      store.resetAccount(accountKey);
      return {
        settings: store.getSettings(),
        onboardingIsGcpTos: readOnboarding(),
        gcpSnapshot: snapshotFor(accountKey),
      };
    }

    if (followupStore) {
      if (method === 'followup.list') return { followups: followupStore.list() };
      if (method === 'followup.add') {
        const res = followupStore.add(params);
        return { item: res.item, deduplicated: res.deduplicated, followups: res.state };
      }
      if (method === 'followup.toggle') {
        const res = followupStore.toggle(params.id);
        return { updated: res.updated, item: res.item || null, followups: res.state };
      }
      if (method === 'followup.update') {
        const res = followupStore.update(params.id, params);
        return { updated: res.updated, item: res.item || null, followups: res.state };
      }
      if (method === 'followup.delete') {
        const res = followupStore.remove(params.id);
        return { removed: res.removed, followups: res.state };
      }
      if (method === 'followup.clearDone') {
        const res = followupStore.clearDone();
        return { removedCount: res.removedCount, followups: res.state };
      }
      if (method === 'followup.setUi') {
        return { followups: followupStore.setUi(params) };
      }
      if (method === 'followup.setSidebarWidget') {
        if (typeof params.visible !== 'boolean') throw new Error('Sidebar visibility must be a boolean');
        const { showSidebarWidget } = store.updateSettings({ showSidebarWidget: params.visible });
        return { showSidebarWidget };
      }
    }

    throw new Error(`Unsupported RPC method: ${method}`);
  };
}

export async function runDaemon() {
  const version = readPluginVersion();
  const appDataDir = getAppDataDir();
  const dataDir = getPluginDataDir();
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const store = createCompanionStore(dataDir);
  const followupStore = createFollowupStore(dataDir);
  const usageReader = createUsageReader({ appDataDir });
  const projectMemory = createProjectMemory(dataDir);
  const appStoragePath = getAppStoragePath();
  const vault = createCredentialVault();
  const accountsStore = createAccountsStore(dataDir, {
    vault,
    appStoragePath,
    relaunch: (opts) => scheduleMacRelaunch({ ...opts, appStoragePath }),
  });
  const onRpc = createRpcHandler({ store, usageReader, followupStore, projectMemory, accountsStore, appDataDir });

  const bridge = startCdpBridge({
    rootDir: ROOT_DIR,
    version,
    portFile: getDevToolsPortFile(),
    async onRpc(request) {
      const reply = await onRpc(request);
      if (request.method === 'followup.setSidebarWidget') {
        void bridge.broadcastFollowups(reply);
      }
      return reply;
    },
    getInitialState: () => ({
      settings: store.getSettings(),
      onboardingIsGcpTos: readOnboardingGcpFlag(),
      followups: followupStore.list(),
      accounts: accountsStore.list(),
    }),
  });

  let syncTimer = 0;
  let turnSyncTimer = 0;
  let lastTurnFinishedAt = 0;
  let dataWatcher = null;

  function readTurnFinishedMarker() {
    try {
      const parsed = JSON.parse(readFileSync(join(dataDir, 'turn-finished.json'), 'utf8'));
      const ts = Number(parsed?.finishedAtMs);
      if (Number.isFinite(ts) && ts > lastTurnFinishedAt) {
        return { ...parsed, finishedAtMs: ts };
      }
    } catch {}
    return null;
  }

  try {
    dataWatcher = watch(dataDir, (_eventType, filename) => {
      const name = filename ? String(filename) : '';
      if (!name || name === 'followups.json') {
        clearTimeout(syncTimer);
        syncTimer = setTimeout(() => {
          try {
            if (followupStore.reload()) {
              void bridge.broadcastFollowups(followupStore.list());
            }
          } catch {}
        }, 120);
      }
      if (!name || name === 'turn-finished.json') {
        clearTimeout(turnSyncTimer);
        turnSyncTimer = setTimeout(() => {
          const marker = readTurnFinishedMarker();
          if (marker) {
            lastTurnFinishedAt = marker.finishedAtMs;
            void bridge.broadcastTurnFinished(marker);
          }
        }, 80);
      }
    });
  } catch {
    dataWatcher = null;
  }

  const shutdown = async () => {
    clearTimeout(syncTimer);
    clearTimeout(turnSyncTimer);
    try {
      dataWatcher?.close();
    } catch {}
    await bridge.stop();
    process.exit(0);
  };

  for (const sig of ['SIGINT', 'SIGTERM']) {
    process.on(sig, () => {
      void shutdown();
    });
  }
}

function canonicalPath(filePath) {
  try {
    return realpathSync(filePath);
  } catch {
    return resolve(filePath);
  }
}

const isMain = (() => {
  if (!process.argv[1]) return false;
  return canonicalPath(process.argv[1]) === canonicalPath(fileURLToPath(import.meta.url));
})();

if (isMain) {
  void runDaemon();
}
