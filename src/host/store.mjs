import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DEFAULT_RATES, estimateRequestCostUsd } from './pricing.mjs';

export const SCHEMA_VERSION = 1;

export const DEFAULT_SETTINGS = {
  enabled: true,
  language: 'auto',
  mode: 'auto', // 'auto' | 'subscription' | 'gcp'
  pricingMode: 'standard', // 'standard' | 'promo'
  rateMultiplier: 1,
  includeCliUsage: true,
  showSidebarWidget: true,
  enableProfileCard: true,
  enableFollowup: true,
  enableVoiceOrb: true,
  voiceVisualMode: 'orb', // 'orb' | 'ambient'
  enablePillComposer: false,
  enableUserBubble: false,
  userBubbleShape: 'default', // 'default' | 'pill'
  userBubbleLightPreset: 'accent', // 'accent' | 'slate' | 'ocean' | 'sage' | 'sand' | 'plum' | 'custom'
  userBubbleLightColor: '#EDF3FD',
  userBubbleLightStrength: 20,
  userBubbleDarkPreset: 'slate',
  userBubbleDarkColor: '#243044',
  userBubbleDarkStrength: 32,
  tierBadgeStyle: 'pearl', // 'pearl' | 'tinted'
};

const ALLOWED_LANGUAGES = new Set(['auto', 'zh-CN', 'zh-TW', 'en', 'ja']);
const ALLOWED_MODES = new Set(['auto', 'subscription', 'gcp']);
const ALLOWED_PRICING_MODES = new Set(['standard', 'promo']);
const ALLOWED_VOICE_VISUAL_MODES = new Set(['orb', 'ambient']);
const ALLOWED_BADGE_STYLES = new Set(['pearl', 'tinted']);
const ALLOWED_BUBBLE_PRESETS = new Set(['accent', 'slate', 'ocean', 'sage', 'sand', 'plum', 'custom']);
const ALLOWED_BUBBLE_SHAPES = new Set(['default', 'pill']);

function sanitizeHexColor(raw, fallback) {
  const s = typeof raw === 'string' ? raw.trim() : '';
  return /^#[0-9a-fA-F]{6}$/.test(s) ? s.toUpperCase() : fallback;
}

function sanitizeBubbleStrength(raw, fallback) {
  let num = NaN;
  if (typeof raw === 'number') {
    num = raw;
  } else if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (/^-?\d+(\.\d+)?$/.test(trimmed)) num = Number(trimmed);
  }
  if (!Number.isFinite(num)) return fallback;
  return Math.max(10, Math.min(100, Math.round(num)));
}

export function normalizeAccountKey(raw) {
  const cleaned = String(raw || '').trim().toLowerCase();
  return cleaned || 'default';
}

function sanitizeUsd(raw, fallback = 0) {
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0) return fallback;
  return Math.round(num * 1000000) / 1000000;
}

export function sanitizeSettings(raw, base = DEFAULT_SETTINGS) {
  const next = { ...(base || DEFAULT_SETTINGS) };
  if (!raw || typeof raw !== 'object') return next;
  if (typeof raw.enabled === 'boolean') next.enabled = raw.enabled;
  if (typeof raw.language === 'string' && ALLOWED_LANGUAGES.has(raw.language)) next.language = raw.language;
  if (typeof raw.mode === 'string' && ALLOWED_MODES.has(raw.mode)) next.mode = raw.mode;
  if (typeof raw.pricingMode === 'string' && ALLOWED_PRICING_MODES.has(raw.pricingMode)) next.pricingMode = raw.pricingMode;
  if (raw.rateMultiplier !== undefined) {
    const mult = Number(raw.rateMultiplier);
    if (Number.isFinite(mult) && mult > 0 && mult <= 20) {
      next.rateMultiplier = Math.round(mult * 1000) / 1000;
    }
  }
  if (typeof raw.includeCliUsage === 'boolean') next.includeCliUsage = raw.includeCliUsage;
  if (typeof raw.showSidebarWidget === 'boolean') next.showSidebarWidget = raw.showSidebarWidget;
  if (typeof raw.enableProfileCard === 'boolean') next.enableProfileCard = raw.enableProfileCard;
  if (typeof raw.enableFollowup === 'boolean') next.enableFollowup = raw.enableFollowup;
  if (typeof raw.enableVoiceOrb === 'boolean') next.enableVoiceOrb = raw.enableVoiceOrb;
  if (typeof raw.enablePillComposer === 'boolean') next.enablePillComposer = raw.enablePillComposer;
  if (typeof raw.enableUserBubble === 'boolean') next.enableUserBubble = raw.enableUserBubble;
  if (typeof raw.userBubbleShape === 'string' && ALLOWED_BUBBLE_SHAPES.has(raw.userBubbleShape)) {
    next.userBubbleShape = raw.userBubbleShape;
  }
  if (typeof raw.voiceVisualMode === 'string' && ALLOWED_VOICE_VISUAL_MODES.has(raw.voiceVisualMode)) {
    next.voiceVisualMode = raw.voiceVisualMode;
  }
  if (typeof raw.userBubbleLightPreset === 'string' && ALLOWED_BUBBLE_PRESETS.has(raw.userBubbleLightPreset)) {
    next.userBubbleLightPreset = raw.userBubbleLightPreset;
  }
  next.userBubbleLightColor = sanitizeHexColor(raw.userBubbleLightColor, next.userBubbleLightColor);
  if (raw.userBubbleLightStrength !== undefined) {
    next.userBubbleLightStrength = sanitizeBubbleStrength(raw.userBubbleLightStrength, next.userBubbleLightStrength);
  }
  if (typeof raw.userBubbleDarkPreset === 'string' && ALLOWED_BUBBLE_PRESETS.has(raw.userBubbleDarkPreset)) {
    next.userBubbleDarkPreset = raw.userBubbleDarkPreset;
  }
  next.userBubbleDarkColor = sanitizeHexColor(raw.userBubbleDarkColor, next.userBubbleDarkColor);
  if (raw.userBubbleDarkStrength !== undefined) {
    next.userBubbleDarkStrength = sanitizeBubbleStrength(raw.userBubbleDarkStrength, next.userBubbleDarkStrength);
  }
  if (typeof raw.tierBadgeStyle === 'string' && ALLOWED_BADGE_STYLES.has(raw.tierBadgeStyle)) {
    next.tierBadgeStyle = raw.tierBadgeStyle;
  }
  return next;
}

function sanitizeGrantDay(raw, fallback = 1) {
  const num = Number(raw);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(1, Math.min(31, Math.trunc(num)));
}

/**
 * Count how many monthly grant anchor timestamps fall strictly after `sinceMs`
 * and on or before `nowMs`. Clamps `grantDay` safely for shorter months.
 */
export function countMonthlyGrantsBetween(sinceMs, nowMs, grantDay = 1) {
  if (!Number.isFinite(sinceMs) || !Number.isFinite(nowMs) || nowMs <= sinceMs) return 0;
  const target = sanitizeGrantDay(grantDay, 1);
  const start = new Date(sinceMs);
  const end = new Date(nowMs);
  let y = start.getFullYear();
  let m = start.getMonth();
  const endY = end.getFullYear();
  const endM = end.getMonth();
  let count = 0;

  while (y < endY || (y === endY && m <= endM)) {
    const maxDay = new Date(y, m + 1, 0).getDate();
    const day = Math.min(target, maxDay);
    const grantTs = new Date(y, m, day, 0, 0, 0, 0).getTime();
    if (grantTs > sinceMs && grantTs <= nowMs) count++;
    m++;
    if (m >= 12) {
      m = 0;
      y++;
    }
  }
  return count;
}

function sanitizeAccountRecord(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const currentRemainingUsd = sanitizeUsd(raw.currentRemainingUsd, 0);
  const currentTotalRaw = sanitizeUsd(raw.currentTotalUsd, currentRemainingUsd);
  const currentTotalUsd = Math.max(currentRemainingUsd, currentTotalRaw);
  const totalRemainingUsd = sanitizeUsd(raw.totalRemainingUsd, 0);
  const totalTotalRaw = sanitizeUsd(raw.totalTotalUsd, totalRemainingUsd);
  const totalTotalUsd = Math.max(totalRemainingUsd, totalTotalRaw);
  const monthlyGrantUsd = sanitizeUsd(raw.monthlyGrantUsd, 0);
  const monthlyGrantDay = sanitizeGrantDay(raw.monthlyGrantDay, 1);
  const calibratedAtMs = Number.isFinite(Number(raw.calibratedAtMs)) && Number(raw.calibratedAtMs) > 0
    ? Number(raw.calibratedAtMs)
    : 0;
  if (!calibratedAtMs) return null;
  return {
    currentRemainingUsd,
    currentTotalUsd,
    totalRemainingUsd,
    totalTotalUsd,
    monthlyGrantUsd,
    monthlyGrantDay,
    calibratedAtMs,
    updatedAtMs: Number.isFinite(Number(raw.updatedAtMs)) ? Number(raw.updatedAtMs) : calibratedAtMs,
  };
}

function writeJsonAtomic(filePath, payload) {
  const dir = dirname(filePath);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmpPath = join(dir, `.state.${process.pid}.${randomBytes(6).toString('hex')}.tmp`);
  try {
    writeFileSync(tmpPath, JSON.stringify(payload, null, 2) + '\n', { encoding: 'utf8', flag: 'wx', mode: 0o600 });
    renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      rmSync(tmpPath, { force: true });
    } catch {}
    throw err;
  }
}

export function createCompanionStore(dataDir, { now = () => Date.now(), rates = DEFAULT_RATES } = {}) {
  const stateFile = join(dataDir, 'state.json');

  function load() {
    const empty = {
      schemaVersion: SCHEMA_VERSION,
      settings: { ...DEFAULT_SETTINGS },
      gcpAccounts: {},
    };
    try {
      if (!existsSync(stateFile)) return empty;
      const parsed = JSON.parse(readFileSync(stateFile, 'utf8'));
      if (!parsed || typeof parsed !== 'object') return empty;
      const settings = sanitizeSettings(parsed.settings, DEFAULT_SETTINGS);
      const gcpAccounts = {};
      if (parsed.gcpAccounts && typeof parsed.gcpAccounts === 'object') {
        for (const [key, rec] of Object.entries(parsed.gcpAccounts)) {
          const cleanKey = normalizeAccountKey(key);
          const cleanRec = sanitizeAccountRecord(rec);
          if (cleanRec) gcpAccounts[cleanKey] = cleanRec;
        }
      }
      return {
        schemaVersion: SCHEMA_VERSION,
        settings,
        gcpAccounts,
      };
    } catch {
      return empty;
    }
  }

  let state = load();

  function persist() {
    writeJsonAtomic(stateFile, state);
  }

  function getSettings() {
    return { ...state.settings };
  }

  function updateSettings(patch) {
    const next = {
      ...state,
      settings: sanitizeSettings(patch, state.settings),
    };
    writeJsonAtomic(stateFile, next);
    state = next;
    return getSettings();
  }

  function getAccountCalibration(accountKey) {
    const key = normalizeAccountKey(accountKey);
    const rec = state.gcpAccounts[key];
    return rec ? { ...rec } : null;
  }

  /**
   * Calibrate current & total GCP credit balances for an account.
   * Resets the deduction anchor timestamp to `now()`.
   */
  function calibrateAccount(accountKey, payload) {
    if (!payload || typeof payload !== 'object') {
      throw new Error('Invalid calibration payload');
    }
    const key = normalizeAccountKey(accountKey);
    const curRem = Number(payload.currentRemainingUsd);
    const totRem = Number(payload.totalRemainingUsd);
    if (!Number.isFinite(curRem) || curRem < 0 || !Number.isFinite(totRem) || totRem < 0) {
      throw new Error('Remaining credit values must be non-negative numbers');
    }

    const curTotInput = payload.currentTotalUsd === '' || payload.currentTotalUsd == null ? curRem : Number(payload.currentTotalUsd);
    const totTotInput = payload.totalTotalUsd === '' || payload.totalTotalUsd == null ? totRem : Number(payload.totalTotalUsd);
    if (!Number.isFinite(curTotInput) || curTotInput < 0 || !Number.isFinite(totTotInput) || totTotInput < 0) {
      throw new Error('Total credit values must be non-negative numbers');
    }

    const grantRaw = payload.monthlyGrantUsd === '' || payload.monthlyGrantUsd == null ? 0 : Number(payload.monthlyGrantUsd);
    if (!Number.isFinite(grantRaw) || grantRaw < 0) {
      throw new Error('Monthly grant amount must be a non-negative number');
    }

    const currentRemainingUsd = sanitizeUsd(curRem, 0);
    const currentTotalUsd = Math.max(currentRemainingUsd, sanitizeUsd(curTotInput, currentRemainingUsd));
    const totalRemainingUsd = sanitizeUsd(totRem, 0);
    const totalTotalUsd = Math.max(totalRemainingUsd, sanitizeUsd(totTotInput, totalRemainingUsd));
    const monthlyGrantUsd = sanitizeUsd(grantRaw, 0);
    const monthlyGrantDay = sanitizeGrantDay(payload.monthlyGrantDay, 1);
    const ts = Number.isFinite(Number(payload.calibratedAtMs)) && Number(payload.calibratedAtMs) > 0
      ? Number(payload.calibratedAtMs)
      : now();

    const record = {
      currentRemainingUsd,
      currentTotalUsd,
      totalRemainingUsd,
      totalTotalUsd,
      monthlyGrantUsd,
      monthlyGrantDay,
      calibratedAtMs: ts,
      updatedAtMs: ts,
    };

    state = {
      ...state,
      gcpAccounts: {
        ...state.gcpAccounts,
        [key]: record,
      },
    };
    persist();
    return { ...record };
  }

  function resetAccount(accountKey) {
    const key = normalizeAccountKey(accountKey);
    if (!state.gcpAccounts[key]) return false;
    const nextAccounts = { ...state.gcpAccounts };
    delete nextAccounts[key];
    state = {
      ...state,
      gcpAccounts: nextAccounts,
    };
    persist();
    return true;
  }

  /**
   * Compute an idempotent GCP credit snapshot from baseline calibration and local usage events.
   */
  function computeGcpSnapshot(accountKey, usageResult = { events: [] }, customSettings = null) {
    const key = normalizeAccountKey(accountKey);
    const rec = state.gcpAccounts[key];
    const activeSettings = customSettings || state.settings;
    const nowMs = now();
    if (!rec) {
      return {
        accountKey: key,
        calibrated: false,
        calibratedAtMs: 0,
        currentBaselineUsd: 0,
        currentTotalUsd: 0,
        currentRemainingUsd: 0,
        currentFraction: null,
        totalBaselineUsd: 0,
        totalTotalUsd: 0,
        totalRemainingUsd: 0,
        totalFraction: null,
        monthlyGrantUsd: 0,
        monthlyGrantDay: 1,
        grantPeriods: 0,
        accruedMonthlyGrantUsd: 0,
        spentSinceCalibrationUsd: 0,
        requestCount: 0,
        unpricedCount: 0,
        computedAtMs: nowMs,
      };
    }

    const events = Array.isArray(usageResult?.events) ? usageResult.events : [];
    let spentUsd = 0;
    let requestCount = 0;
    let unpricedCount = 0;

    for (const ev of events) {
      if (!Number.isFinite(ev?.timestampMs) || ev.timestampMs <= rec.calibratedAtMs) continue;
      requestCount++;
      const usd = estimateRequestCostUsd(ev, rates, {
        pricingMode: activeSettings.pricingMode,
        rateMultiplier: activeSettings.rateMultiplier,
      });
      if (usd === null) {
        unpricedCount++;
      } else {
        spentUsd += usd;
      }
    }

    const grantPeriods = rec.monthlyGrantUsd > 0
      ? countMonthlyGrantsBetween(rec.calibratedAtMs, nowMs, rec.monthlyGrantDay)
      : 0;
    const accruedMonthlyGrantUsd = Math.round(grantPeriods * rec.monthlyGrantUsd * 1000000) / 1000000;

    const spentRounded = Math.round(spentUsd * 1000000) / 1000000;
    const effectiveCurrentRemaining = Math.max(0, Math.round((rec.currentRemainingUsd - spentRounded) * 1000000) / 1000000);
    const effectiveTotalTotalUsd = Math.round((rec.totalTotalUsd + accruedMonthlyGrantUsd) * 1000000) / 1000000;
    const effectiveTotalRemaining = Math.max(
      0,
      Math.round((rec.totalRemainingUsd + accruedMonthlyGrantUsd - spentRounded) * 1000000) / 1000000,
    );

    const currentFraction = rec.currentTotalUsd > 0
      ? Math.max(0, Math.min(1, effectiveCurrentRemaining / rec.currentTotalUsd))
      : 0;
    const totalFraction = effectiveTotalTotalUsd > 0
      ? Math.max(0, Math.min(1, effectiveTotalRemaining / effectiveTotalTotalUsd))
      : 0;

    return {
      accountKey: key,
      calibrated: true,
      calibratedAtMs: rec.calibratedAtMs,
      currentBaselineUsd: rec.currentRemainingUsd,
      currentTotalUsd: rec.currentTotalUsd,
      currentRemainingUsd: effectiveCurrentRemaining,
      currentFraction,
      totalBaselineUsd: rec.totalRemainingUsd,
      totalTotalUsd: effectiveTotalTotalUsd,
      totalRemainingUsd: effectiveTotalRemaining,
      totalFraction,
      monthlyGrantUsd: rec.monthlyGrantUsd,
      monthlyGrantDay: rec.monthlyGrantDay,
      grantPeriods,
      accruedMonthlyGrantUsd,
      spentSinceCalibrationUsd: spentRounded,
      requestCount,
      unpricedCount,
      computedAtMs: nowMs,
    };
  }

  return {
    stateFile,
    getSettings,
    updateSettings,
    getAccountCalibration,
    calibrateAccount,
    resetAccount,
    computeGcpSnapshot,
  };
}
