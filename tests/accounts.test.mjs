import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createAccountsStore } from '../src/host/accounts-store.mjs';
import {
  ACTIVE_SERVICE,
  ACTIVE_TARGET,
  ACTIVE_USERNAME,
  VAULT_SERVICE,
  buildMacKeychainWriteScript,
  createCredentialVault,
  extractCredentialEmail,
  vaultTargetFor,
} from '../src/host/credential-vault.mjs';
import {
  buildCleanEnv,
  resolveMacAntigravityApp,
  sanitizeOnboardingSync,
  scheduleMacRelaunch,
} from '../src/host/mac-relaunch.mjs';
import { createCompanionStore } from '../src/host/store.mjs';
import { createRpcHandler } from '../sidecars/daemon/main.mjs';

function makeTempDir(prefix) {
  return mkdtempSync(join(tmpdir(), prefix));
}

function makeFakeVault(initialMap = {}) {
  const slots = new Map(Object.entries(initialMap));
  const hashOf = (text) => createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex').slice(0, 12).toUpperCase();
  return {
    slots,
    supported: true,
    probe: () => ({ supported: true, backend: 'mock', reason: '' }),
    has: (target) => slots.has(target),
    hasSaved: (id) => slots.has(vaultTargetFor(id)),
    inspect: (target) => {
      if (!slots.has(target)) return { exists: false, hash: '' };
      const text = slots.get(target);
      return { exists: true, hash: hashOf(text), email: extractCredentialEmail(text) };
    },
    inspectActive() {
      return this.inspect(ACTIVE_TARGET);
    },
    inspectSaved(id) {
      return this.inspect(vaultTargetFor(id));
    },
    saveActiveTo(id, { expectedEmail = '' } = {}) {
      const secret = slots.get(ACTIVE_TARGET);
      if (!secret) return { ok: false, error: 'missing active' };
      const actualEmail = extractCredentialEmail(secret);
      if (expectedEmail && actualEmail && actualEmail !== expectedEmail.toLowerCase()) {
        return { ok: false, mismatch: true, actualEmail, expectedEmail };
      }
      slots.set(vaultTargetFor(id), secret);
      return { ok: true, hash: hashOf(secret), email: actualEmail };
    },
    restoreToActive(id, { expectedEmail = '' } = {}) {
      const secret = slots.get(vaultTargetFor(id));
      if (!secret) return { ok: false, error: 'missing slot' };
      const actualEmail = extractCredentialEmail(secret);
      if (expectedEmail && actualEmail && actualEmail !== expectedEmail.toLowerCase()) {
        return { ok: false, mismatch: true, actualEmail, expectedEmail };
      }
      slots.set(ACTIVE_TARGET, secret);
      return { ok: true, hash: hashOf(secret), email: actualEmail };
    },
    removeSaved(id) {
      slots.delete(vaultTargetFor(id));
      return { ok: true };
    },
  };
}

test('credential-vault extracts direct and nested base64 emails, embeds Apple partition ACL, and branches stdin writes', () => {
  assert.equal(extractCredentialEmail(JSON.stringify({ id_token_email: 'Alice@Example.com' })), 'alice@example.com');
  const inner = Buffer.from(JSON.stringify({ id_token_email: 'Nested@Example.com' }), 'utf8').toString('base64');
  assert.equal(extractCredentialEmail(JSON.stringify({ token: inner })), 'nested@example.com');
  assert.equal(extractCredentialEmail('not-json'), '');

  const jxaWrite = buildMacKeychainWriteScript({ service: VAULT_SERVICE, account: 'acct-1', dataBase64: 'YWJj' });
  assert.match(jxaWrite, /teamid:EQHXZ8M8AV/);
  assert.match(jxaWrite, /SecACLSetContents/);

  // Non-darwin probe reports clear unsupported message.
  const winVault = createCredentialVault({ platform: 'linux', runSpawn: () => ({ status: 1 }) });
  assert.equal(winVault.probe().supported, false);
  assert.match(winVault.probe().reason, /macOS/);

  // Mocked darwin vault tests hex vs raw vs JXA write branching, mismatch abort, and remove tolerance.
  const calls = [];
  const smallPayload = JSON.stringify({ id_token_email: 'alpha@example.com', token: 'abc' });
  const mediumPayload = JSON.stringify({ id_token_email: 'alpha@example.com', pad: 'm'.repeat(2400) });
  const largePayload = JSON.stringify({ id_token_email: 'alpha@example.com', pad: 'x'.repeat(4200) });
  let readSecret = smallPayload;

  const vault = createCredentialVault({
    platform: 'darwin',
    runSpawn(cmd, args, opts) {
      calls.push({ cmd, args, input: opts?.input });
      if (cmd === '/usr/bin/security' && args[0] === 'find-generic-password') {
        return { status: 0, stdout: Buffer.from(readSecret + '\n', 'utf8') };
      }
      if (cmd === '/usr/bin/security' && args[0] === 'delete-generic-password') {
        return { status: 44 };
      }
      return { status: 0, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) };
    },
  });

  // Small secret writes via `/usr/bin/security -i` stdin with hex encoding.
  const okSmall = vault.saveActiveTo('acct-1', { expectedEmail: 'alpha@example.com' });
  assert.equal(okSmall.ok, true);
  assert.equal(calls.at(-1).cmd, '/usr/bin/security');
  assert.deepEqual(calls.at(-1).args, ['-i']);
  assert.match(calls.at(-1).input, new RegExp(`add-generic-password -U -s "${VAULT_SERVICE}" -a "acct-1" -X `));

  // Medium printable ASCII payload writes via `/usr/bin/security -i` stdin with `-w` to preserve ACLs.
  readSecret = mediumPayload;
  const okMedium = vault.saveActiveTo('acct-mid', { expectedEmail: 'alpha@example.com' });
  assert.equal(okMedium.ok, true);
  assert.equal(calls.at(-1).cmd, '/usr/bin/security');
  assert.match(calls.at(-1).input, new RegExp(`add-generic-password -U -s "${VAULT_SERVICE}" -a "acct-mid" -w '`));

  // Email mismatch skips Keychain write cleanly.
  readSecret = smallPayload;
  const mismatch = vault.saveActiveTo('acct-1', { expectedEmail: 'other@example.com' });
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.mismatch, true);
  assert.equal(mismatch.actualEmail, 'alpha@example.com');

  // Payload > 3800 bytes routes through JXA osascript stdin.
  readSecret = largePayload;
  const okLarge = vault.saveActiveTo('acct-2', { expectedEmail: 'alpha@example.com' });
  assert.equal(okLarge.ok, true);
  assert.equal(calls.at(-1).cmd, '/usr/bin/osascript');
  assert.match(calls.at(-1).input, /teamid:EQHXZ8M8AV/);

  // Active target uses gemini/antigravity.
  const okRestore = vault.restoreToActive('acct-2', { expectedEmail: 'alpha@example.com' });
  assert.equal(okRestore.ok, true);
  assert.equal(calls.some((c) => c.args?.[0] === 'find-generic-password' && c.args.includes(ACTIVE_SERVICE) && c.args.includes(ACTIVE_USERNAME)), true);

  // errSecItemNotFound (exit 44) counts as successful remove.
  assert.equal(vault.removeSaved('acct-1').ok, true);
});

test('accounts-store handles syncActive, pendingSwitch anti-clobber, prepare/completeAdd, manual switch, and remove guards', async () => {
  const dir = makeTempDir('ag-cmp-accts-');
  const storagePath = join(dir, 'app_storage.json');
  writeFileSync(
    storagePath,
    JSON.stringify({
      'agy.onboarding.lastLoginUsername': 'alpha@example.com',
      'agy.onboarding.lastLoginIsGcpTos': 'false',
    }),
    'utf8',
  );

  try {
    const tokenAlpha = JSON.stringify({ id_token_email: 'alpha@example.com', r: '1' });
    const tokenBeta = JSON.stringify({ id_token_email: 'beta@example.com', r: '2' });
    const vault = makeFakeVault({ [ACTIVE_TARGET]: tokenAlpha });
    const relaunches = [];
    const store = createAccountsStore(dir, {
      vault,
      appStoragePath: storagePath,
      now: () => 1_700_000_000_000,
      relaunch: (opts) => {
        relaunches.push(opts || {});
        return { scheduled: true, target: '/Applications/Antigravity.app' };
      },
    });

    // 1. Sync first active account.
    const s1 = store.syncActive({
      email: 'alpha@example.com',
      name: 'Alpha',
      tier: { id: 'g1-pro', name: 'Google AI Pro' },
      groups: [
        {
          displayName: 'Gemini',
          buckets: [{ bucketId: 'gemini-5h', window: '5h', remainingFraction: 0.9, resetTimeMs: 1_700_010_000_000 }],
        },
      ],
    });
    assert.equal(s1.accounts.length, 1);
    const alphaId = s1.activeId;
    assert.equal(s1.accounts[0].hasCredential, true);
    assert.equal(s1.accounts[0].onboardingAccepted, true);
    assert.equal(s1.accounts[0].isGcpTos, false);
    assert.equal('credHash' in s1.accounts[0], false);

    // 2. prepareAdd backs up current account and returns prevCredHash.
    const prep = store.prepareAdd();
    assert.equal(prep.ok, true);
    assert.equal(prep.backedUpId, alphaId);
    assert.ok(prep.prevCredHash);

    // 3. Cancelled OAuth login triggers no relaunch.
    const cancelled = store.completeAdd({
      email: 'alpha@example.com',
      prevEmail: 'alpha@example.com',
      prevCredHash: prep.prevCredHash,
      triggerRelaunch: true,
    });
    assert.equal(cancelled.relaunching, false);
    assert.equal(relaunches.length, 0);

    // 4. Successful OAuth swaps active Keychain to Beta and completeAdd triggers relaunch.
    vault.slots.set(ACTIVE_TARGET, tokenBeta);
    const completed = store.completeAdd({
      email: 'beta@example.com',
      prevEmail: 'alpha@example.com',
      prevCredHash: prep.prevCredHash,
      triggerRelaunch: true,
    });
    assert.equal(completed.relaunching, true);
    assert.equal(completed.accounts.length, 2);
    const betaId = completed.activeId;
    assert.notEqual(betaId, alphaId);
    assert.equal(relaunches.length, 1);

    // 5. Anti-clobber lock ignores syncActive from departing Alpha window while pendingSwitch targets Beta.
    const ignored = store.syncActive({ email: 'alpha@example.com', name: 'Stale Alpha' });
    assert.equal(ignored.activeId, betaId);

    // Syncing matching Beta clears pendingSwitch lock.
    const betaSynced = store.syncActive({ email: 'beta@example.com', name: 'Beta' });
    assert.equal(betaSynced.activeId, betaId);

    // 6. Mismatched active keyring refuses overwrite cleanly.
    vault.slots.set(ACTIVE_TARGET, tokenAlpha);
    const mismatchRes = store.syncActive({ email: 'beta@example.com', name: 'Beta' });
    assert.equal(mismatchRes.credentialMismatch.uiEmail, 'beta@example.com');
    assert.equal(mismatchRes.credentialMismatch.credentialEmail, 'alpha@example.com');

    // Restore Beta active keyring and switch manually back to Alpha.
    vault.slots.set(ACTIVE_TARGET, tokenBeta);
    const switched = store.switchAccount(alphaId, { triggerRelaunch: true });
    assert.equal(switched.ok, true);
    assert.equal(switched.relaunching, true);
    assert.equal(switched.activeId, alphaId);
    assert.equal(extractCredentialEmail(vault.slots.get(ACTIVE_TARGET)), 'alpha@example.com');
    assert.deepEqual(relaunches.at(-1).onboardingSync, { email: 'alpha@example.com', isGcpTos: false });

    // 7. Removing active account is blocked; removing inactive Beta removes slot too.
    assert.throws(() => store.removeAccount(alphaId), /切换/);
    const removed = store.removeAccount(betaId);
    assert.equal(removed.accounts.length, 1);
    assert.equal(vault.hasSaved(betaId), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('mac-relaunch resolves Antigravity bundle, scrubs env, validates onboarding inputs, and spawns detached relaunch', () => {
  const app = resolveMacAntigravityApp({
    env: { ANTIGRAVITY_AGENTAPI_EXE: '/Applications/Antigravity.app/Contents/MacOS/antigravity-agentapi' },
    exists: (p) => p === '/Applications/Antigravity.app',
  });
  assert.equal(app, '/Applications/Antigravity.app');

  assert.deepEqual(sanitizeOnboardingSync({ email: 'user@example.com', isGcpTos: true }), {
    email: 'user@example.com',
    isGcpTos: true,
  });
  assert.equal(sanitizeOnboardingSync({ email: 'bad";rm -rf /@example.com' }), null);

  const cleaned = buildCleanEnv({
    PATH: '/usr/bin',
    ELECTRON_RUN_AS_NODE: '1',
    NODE_OPTIONS: '--inspect',
    ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:9999',
    ANTIGRAVITY_SIDECAR_TOKEN: 'secret',
  });
  assert.equal(cleaned.PATH, '/usr/bin');
  assert.equal('ELECTRON_RUN_AS_NODE' in cleaned, false);
  assert.equal('ANTIGRAVITY_SIDECAR_TOKEN' in cleaned, false);

  const spawned = [];
  const res = scheduleMacRelaunch({
    appPath: '/Applications/Antigravity.app',
    appStoragePath: '/tmp/app_storage.json',
    onboardingSync: { email: 'user@example.com', isGcpTos: false },
    platform: 'darwin',
    exists: (p) => p === '/Applications/Antigravity.app',
    spawnProcess(cmd, args, opts) {
      spawned.push({ cmd, args, opts });
      return { unref() {} };
    },
  });
  assert.equal(res.scheduled, true);
  assert.equal(spawned.length, 1);
  assert.equal(spawned[0].cmd, 'sh');
  assert.equal(spawned[0].opts.detached, true);
  assert.match(spawned[0].args[1], /--remote-debugging-port=0/);
  assert.equal(spawned[0].opts.env.AGY_CMP_ONBOARDING_EMAIL, 'user@example.com');

  const linuxFallback = scheduleMacRelaunch({ platform: 'linux' });
  assert.equal(linuxFallback.scheduled, false);
  assert.equal(linuxFallback.manualRestartRequired, true);
});

test('daemon createRpcHandler dispatches accounts.* RPC methods cleanly', async () => {
  const dir = makeTempDir('ag-cmp-daemon-accts-');
  try {
    const store = createCompanionStore(dir);
    const vault = makeFakeVault({
      [ACTIVE_TARGET]: JSON.stringify({ id_token_email: 'one@example.com' }),
    });
    vault.slots.set(vaultTargetFor('acct-two'), JSON.stringify({ id_token_email: 'two@example.com' }));
    const accountsStore = createAccountsStore(dir, {
      vault,
      appStoragePath: join(dir, 'missing_app_storage.json'),
      relaunch: () => ({ scheduled: true }),
    });

    const handleRpc = createRpcHandler({
      store,
      usageReader: { collectUsageSince: () => ({ events: [] }) },
      accountsStore,
      readOnboarding: () => false,
      appDataDir: dir,
    });

    const synced = await handleRpc({
      method: 'accounts.syncActive',
      params: { snapshot: { email: 'one@example.com', name: 'One' } },
    });
    assert.equal(synced.accounts.length, 1);

    const stateRes = await handleRpc({ method: 'state.get', params: { accountKey: 'one@example.com' } });
    assert.equal(stateRes.accounts.accounts.length, 1);

    const listed = await handleRpc({ method: 'accounts.list' });
    assert.equal(listed.accounts[0].email, 'one@example.com');

    const switched = await handleRpc({
      method: 'accounts.switch',
      params: { accountId: listed.activeId, relaunch: false },
    });
    assert.equal(switched.ok, true);
    assert.equal(switched.unchanged, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
