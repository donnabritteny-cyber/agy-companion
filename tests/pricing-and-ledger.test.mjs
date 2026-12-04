import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { buildRendererBundle } from '../src/host/bundle-builder.mjs';
import { createRpcHandler } from '../sidecars/daemon/main.mjs';
import { DEFAULT_RATES, estimateRequestCostUsd, normalizeModelKey, resolveModelRate } from '../src/host/pricing.mjs';
import {
  DEFAULT_SETTINGS,
  countMonthlyGrantsBetween,
  createCompanionStore,
  normalizeAccountKey,
  sanitizeSettings,
} from '../src/host/store.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('normalizeModelKey handles direct labels and Orchestrator aliases', () => {
  assert.equal(normalizeModelKey('Gemini 4 Neon (High)'), 'gemini-4-neon');
  assert.equal(normalizeModelKey('Orchestrator (Claude Opus 4.5)', 'planner'), 'claude-opus-4-5');
  assert.equal(normalizeModelKey('Orchestrator', 'execution'), 'gemini-4-hydrogen');
  assert.equal(normalizeModelKey('Orchestrator', 'planner'), 'gemini-4-carbon');
});

test('estimateRequestCostUsd applies promo/standard rates, multiplier, and null on unknown models', () => {
  const promoReq = {
    model: 'gemini-4-carbon',
    timestampMs: Date.parse('2026-11-29T10:00:00Z'),
    inputTokens: 1_000_000,
    cacheReadTokens: 1_000_000,
    outputTokens: 100_000,
  };
  // Standard rate after promo expires: 4 + 0.2 + 2 = 6.2
  assert.equal(estimateRequestCostUsd(promoReq, DEFAULT_RATES, { pricingMode: 'standard' }), 6.2);
  // Promo rate before 2026-12-01: 2 + 0.1 + 1 = 3.1
  assert.equal(estimateRequestCostUsd(promoReq, DEFAULT_RATES, { pricingMode: 'promo' }), 3.1);
  // Rate multiplier scales cost linearly
  assert.equal(estimateRequestCostUsd(promoReq, DEFAULT_RATES, { pricingMode: 'promo', rateMultiplier: 2 }), 6.2);
  // Unknown model returns null cleanly
  assert.equal(estimateRequestCostUsd({ model: 'unknown-model-x', inputTokens: 1000 }, DEFAULT_RATES), null);

  const scheduled = resolveModelRate(DEFAULT_RATES[0], { pricingMode: 'promo', date: '2026-11-29' });
  assert.equal(scheduled.promoActive, true);
  assert.equal(scheduled.active.input, 2);
});

test('companion store calibrates, deducts idempotently, clamps totals, and isolates accounts', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-cmp-store-'));
  try {
    let clock = 1_700_000_000_000;
    const store = createCompanionStore(dir, { now: () => clock });

    assert.equal(normalizeAccountKey(' User@Example.COM '), 'user@example.com');
    const uncal = store.computeGcpSnapshot('user@example.com');
    assert.equal(uncal.calibrated, false);
    assert.equal(uncal.currentFraction, null);

    // Calibrate with omitted total => clamps total = remaining
    const rec = store.calibrateAccount('user@example.com', {
      currentRemainingUsd: 120,
      totalRemainingUsd: 620,
      totalTotalUsd: 1000,
    });
    assert.equal(rec.currentTotalUsd, 120);
    assert.equal(rec.totalTotalUsd, 1000);

    // Update total explicitly for clear 40% current and 62% total ratios
    store.calibrateAccount('user@example.com', {
      currentRemainingUsd: 120,
      currentTotalUsd: 300,
      totalRemainingUsd: 620,
      totalTotalUsd: 1000,
      calibratedAtMs: 1_700_000_000_000,
    });

    const events = [
      // Before calibration -> ignored
      { id: 'old-1', model: 'gemini-4-neon', timestampMs: 1_699_999_999_000, inputTokens: 1_000_000, cacheReadTokens: 0, outputTokens: 0 },
      // After calibration -> $3 + $1.5 = $4.5
      { id: 'new-1', model: 'gemini-4-neon', timestampMs: 1_700_000_010_000, inputTokens: 1_000_000, cacheReadTokens: 0, outputTokens: 100_000 },
      // Unknown model -> tracked in unpricedCount without crashing
      { id: 'new-2', model: 'custom-unpriced', timestampMs: 1_700_000_020_000, inputTokens: 500, cacheReadTokens: 0, outputTokens: 500 },
    ];

    const snap1 = store.computeGcpSnapshot('user@example.com', { events });
    const snap2 = store.computeGcpSnapshot('user@example.com', { events });
    assert.equal(snap1.spentSinceCalibrationUsd, 4.5);
    assert.equal(snap1.currentRemainingUsd, 115.5);
    assert.equal(snap1.totalRemainingUsd, 615.5);
    assert.equal(snap1.requestCount, 2);
    assert.equal(snap1.unpricedCount, 1);
    assert.ok(Math.abs(snap1.currentFraction - 115.5 / 300) < 1e-6);
    assert.ok(Math.abs(snap1.totalFraction - 615.5 / 1000) < 1e-6);
    assert.equal(snap2.currentRemainingUsd, snap1.currentRemainingUsd);

    // Other account stays uncalibrated
    const other = store.computeGcpSnapshot('other@example.com', { events });
    assert.equal(other.calibrated, false);

    // Persists across reload
    const reloaded = createCompanionStore(dir, { now: () => clock });
    assert.equal(reloaded.getAccountCalibration('user@example.com').currentTotalUsd, 300);

    // Reset clears account calibration
    assert.equal(reloaded.resetAccount('user@example.com'), true);
    assert.equal(reloaded.getAccountCalibration('user@example.com'), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('bundle-builder compiles valid syntax and RPC handler manages calibrate/sync/reset end-to-end', async () => {
  const bundle = buildRendererBundle({
    rootDir: ROOT,
    origin: 'https://127.0.0.1:12345',
    version: '0.1.0',
    initialState: { settings: { mode: 'auto' }, onboardingIsGcpTos: true },
  });
  assert.ok(bundle.hash.length === 16);
  // Compiles cleanly in a JS VM without syntax errors
  new vm.Script(bundle.script);

  const dir = mkdtempSync(join(tmpdir(), 'agy-cmp-rpc-'));
  try {
    let clock = 1_700_000_000_000;
    const store = createCompanionStore(dir, { now: () => clock });
    const fakeUsageReader = {
      collectUsageSince: (sinceMs) => ({
        events: sinceMs === 1_700_000_000_000
          ? [{ id: 'r1', model: 'gemini-4-neon', timestampMs: 1_700_000_005_000, inputTokens: 1_000_000, cacheReadTokens: 0, outputTokens: 0 }]
          : [],
        scannedFiles: 1,
      }),
    };
    const rpc = createRpcHandler({
      store,
      usageReader: fakeUsageReader,
      readOnboarding: () => true,
      appDataDir: dir,
    });

    const s0 = await rpc({ method: 'state.get', params: { accountKey: 'dev@example.com' } });
    assert.equal(s0.onboardingIsGcpTos, true);
    assert.equal(s0.gcpSnapshot.calibrated, false);

    const s1 = await rpc({
      method: 'gcp.calibrate',
      params: {
        accountKey: 'dev@example.com',
        currentRemainingUsd: 100,
        currentTotalUsd: 200,
        totalRemainingUsd: 500,
        totalTotalUsd: 1000,
        calibratedAtMs: 1_700_000_000_000,
      },
    });
    assert.equal(s1.gcpSnapshot.calibrated, true);
    assert.equal(s1.gcpSnapshot.spentSinceCalibrationUsd, 3);
    assert.equal(s1.gcpSnapshot.currentRemainingUsd, 97);
    assert.equal(s1.gcpSnapshot.totalRemainingUsd, 497);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('monthly recurring grant accrues on total credits only and clamps month-end days', () => {
  const jan15 = new Date(2026, 0, 15, 12, 0, 0, 0).getTime();
  const mar20 = new Date(2026, 2, 20, 12, 0, 0, 0).getTime();
  // Grant day 31 -> Jan 31, Feb 28 (non-leap 2026), skips Mar 31 because mar20 < Mar 31 => 2 grants
  assert.equal(countMonthlyGrantsBetween(jan15, mar20, 31), 2);
  // Same day before midnight grant already elapsed -> 0 grants inside same day
  assert.equal(countMonthlyGrantsBetween(jan15, jan15 + 3600_000, 15), 0);

  const dir = mkdtempSync(join(tmpdir(), 'agy-cmp-grant-'));
  try {
    let clock = new Date(2026, 10, 29, 20, 0, 0, 0).getTime(); // Nov 29, 2026
    const store = createCompanionStore(dir, { now: () => clock });
    store.calibrateAccount('team@example.com', {
      currentRemainingUsd: 100,
      currentTotalUsd: 300,
      totalRemainingUsd: 500,
      totalTotalUsd: 1000,
      monthlyGrantUsd: 10,
      monthlyGrantDay: 1,
    });

    const snap0 = store.computeGcpSnapshot('team@example.com');
    assert.equal(snap0.grantPeriods, 0);
    assert.equal(snap0.accruedMonthlyGrantUsd, 0);
    assert.equal(snap0.totalRemainingUsd, 500);
    assert.equal(snap0.totalTotalUsd, 1000);

    // Advance across Dec 1, 2026 and Jan 1, 2027 => +$20 to Total Credit only
    clock = new Date(2027, 0, 10, 12, 0, 0, 0).getTime();
    const snap2 = store.computeGcpSnapshot('team@example.com');
    assert.equal(snap2.grantPeriods, 2);
    assert.equal(snap2.accruedMonthlyGrantUsd, 20);
    assert.equal(snap2.currentRemainingUsd, 100);
    assert.equal(snap2.currentTotalUsd, 300);
    assert.equal(snap2.totalRemainingUsd, 520);
    assert.equal(snap2.totalTotalUsd, 1020);

    // Re-calibrating resets anchor so past grants do not double-count
    store.calibrateAccount('team@example.com', {
      currentRemainingUsd: 80,
      currentTotalUsd: 300,
      totalRemainingUsd: 520,
      totalTotalUsd: 1020,
      monthlyGrantUsd: 10,
      monthlyGrantDay: 1,
    });
    const snapReset = store.computeGcpSnapshot('team@example.com');
    assert.equal(snapReset.grantPeriods, 0);
    assert.equal(snapReset.totalRemainingUsd, 520);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('store validates and persists enableProfileCard, enableFollowup, enableVoiceOrb, voiceVisualMode, enablePillComposer, enableUserBubble, userBubble*, and tierBadgeStyle preferences', () => {
  assert.equal(DEFAULT_SETTINGS.enableProfileCard, true);
  assert.equal(DEFAULT_SETTINGS.enableFollowup, true);
  assert.equal(DEFAULT_SETTINGS.enableVoiceOrb, true);
  assert.equal(DEFAULT_SETTINGS.voiceVisualMode, 'orb');
  assert.equal(DEFAULT_SETTINGS.enablePillComposer, false);
  assert.equal(DEFAULT_SETTINGS.enableUserBubble, false);
  assert.equal(DEFAULT_SETTINGS.userBubbleShape, 'default');
  assert.equal(DEFAULT_SETTINGS.userBubbleLightPreset, 'accent');
  assert.equal(DEFAULT_SETTINGS.userBubbleLightColor, '#EDF3FD');
  assert.equal(DEFAULT_SETTINGS.userBubbleLightStrength, 20);
  assert.equal(DEFAULT_SETTINGS.userBubbleDarkPreset, 'slate');
  assert.equal(DEFAULT_SETTINGS.userBubbleDarkColor, '#243044');
  assert.equal(DEFAULT_SETTINGS.userBubbleDarkStrength, 32);
  assert.equal(DEFAULT_SETTINGS.tierBadgeStyle, 'pearl');

  const sanitizedInvalid = sanitizeSettings(
    {
      enableProfileCard: 'nope',
      enableFollowup: false,
      enableVoiceOrb: 'invalid',
      voiceVisualMode: 'invalid',
      enablePillComposer: 'yes',
      enableUserBubble: 'yes',
      userBubbleShape: 'oval',
      userBubbleLightPreset: 'neon',
      userBubbleLightColor: 'bad-hex',
      userBubbleLightStrength: true,
      userBubbleDarkPreset: 'ocean',
      userBubbleDarkColor: ' #1e293b ',
      userBubbleDarkStrength: 150,
      tierBadgeStyle: 'neon',
    },
    DEFAULT_SETTINGS,
  );
  assert.equal(sanitizedInvalid.enableProfileCard, true);
  assert.equal(sanitizedInvalid.enableFollowup, false);
  assert.equal(sanitizedInvalid.enableVoiceOrb, true);
  assert.equal(sanitizedInvalid.voiceVisualMode, 'orb');
  assert.equal(sanitizedInvalid.enablePillComposer, false);
  assert.equal(sanitizedInvalid.enableUserBubble, false);
  assert.equal(sanitizedInvalid.userBubbleShape, 'default');
  assert.equal(sanitizedInvalid.userBubbleLightPreset, 'accent');
  assert.equal(sanitizedInvalid.userBubbleLightColor, '#EDF3FD');
  assert.equal(sanitizedInvalid.userBubbleLightStrength, 20);
  assert.equal(sanitizedInvalid.userBubbleDarkPreset, 'ocean');
  assert.equal(sanitizedInvalid.userBubbleDarkColor, '#1E293B');
  assert.equal(sanitizedInvalid.userBubbleDarkStrength, 100);
  assert.equal(sanitizedInvalid.tierBadgeStyle, 'pearl');

  const dir = mkdtempSync(join(tmpdir(), 'agy-cmp-prefs-'));
  try {
    const store = createCompanionStore(dir);
    assert.equal(store.getSettings().tierBadgeStyle, 'pearl');
    assert.equal(store.getSettings().voiceVisualMode, 'orb');
    assert.equal(store.getSettings().enablePillComposer, false);
    assert.equal(store.getSettings().enableUserBubble, false);
    assert.equal(store.getSettings().userBubbleShape, 'default');

    const updated = store.updateSettings({
      enableProfileCard: false,
      enableFollowup: true,
      enableVoiceOrb: false,
      voiceVisualMode: 'ambient',
      enablePillComposer: true,
      enableUserBubble: true,
      userBubbleShape: 'pill',
      userBubbleLightPreset: 'custom',
      userBubbleLightColor: '#edf3fd',
      userBubbleLightStrength: 100,
      userBubbleDarkPreset: 'plum',
      userBubbleDarkColor: '#243044',
      userBubbleDarkStrength: 45,
      tierBadgeStyle: 'tinted',
    });
    assert.equal(updated.enableProfileCard, false);
    assert.equal(updated.enableFollowup, true);
    assert.equal(updated.enableVoiceOrb, false);
    assert.equal(updated.voiceVisualMode, 'ambient');
    assert.equal(updated.enablePillComposer, true);
    assert.equal(updated.enableUserBubble, true);
    assert.equal(updated.userBubbleShape, 'pill');
    assert.equal(updated.userBubbleLightPreset, 'custom');
    assert.equal(updated.userBubbleLightColor, '#EDF3FD');
    assert.equal(updated.userBubbleLightStrength, 100);
    assert.equal(updated.userBubbleDarkPreset, 'plum');
    assert.equal(updated.userBubbleDarkColor, '#243044');
    assert.equal(updated.userBubbleDarkStrength, 45);
    assert.equal(updated.tierBadgeStyle, 'tinted');

    const reloaded = createCompanionStore(dir);
    assert.equal(reloaded.getSettings().enableProfileCard, false);
    assert.equal(reloaded.getSettings().enableFollowup, true);
    assert.equal(reloaded.getSettings().enableVoiceOrb, false);
    assert.equal(reloaded.getSettings().voiceVisualMode, 'ambient');
    assert.equal(reloaded.getSettings().enablePillComposer, true);
    assert.equal(reloaded.getSettings().enableUserBubble, true);
    assert.equal(reloaded.getSettings().userBubbleShape, 'pill');
    assert.equal(reloaded.getSettings().userBubbleLightPreset, 'custom');
    assert.equal(reloaded.getSettings().userBubbleLightColor, '#EDF3FD');
    assert.equal(reloaded.getSettings().userBubbleLightStrength, 100);
    assert.equal(reloaded.getSettings().userBubbleDarkPreset, 'plum');
    assert.equal(reloaded.getSettings().userBubbleDarkStrength, 45);
    assert.equal(reloaded.getSettings().tierBadgeStyle, 'tinted');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
