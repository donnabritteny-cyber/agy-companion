/**
 * Official per-million-token USD pricing table & request cost estimator.
 * All estimates are local-only approximations for GCP credit burn tracking.
 */

export const PRICING_VERIFIED_AT = '2026-11-19';

// Standard & promotional per-1M-token USD prices (output includes thinking tokens).
export const DEFAULT_RATES = [
  {
    model: 'gemini-4-carbon',
    input: 2,
    cache: 0.1,
    output: 10,
    until: '2026-12-01',
    next: { input: 4, cache: 0.2, output: 20 },
  },
  {
    model: 'gemini-4-argon',
    input: 2,
    cache: 0.1,
    output: 10,
    until: '2026-12-01',
    next: { input: 4, cache: 0.2, output: 20 },
  },
  { model: 'gemini-4-neon', input: 3, cache: 0.15, output: 15 },
  { model: 'gemini-4-hydrogen', input: 1.5, cache: 0.075, output: 7.5 },
  { model: 'gemini-3-pro', input: 2, cache: 0.2, output: 12 },
  { model: 'gemini-3-flash', input: 0.5, cache: 0.05, output: 3 },
  { model: 'gemini-2.5-pro', input: 1.25, cache: 0.125, output: 10 },
  { model: 'gemini-2.5-flash', input: 0.3, cache: 0.03, output: 2.5 },
  { model: 'gemini-2.5-flash-lite', input: 0.1, cache: 0.01, output: 0.4 },
  { model: 'claude-opus-5-5', input: 4, cache: 0.2, output: 20, cacheWrite: 5 },
  { model: 'claude-sonnet-5-5', input: 2, cache: 0.1, output: 10, cacheWrite: 2.5 },
  { model: 'claude-haiku-4-5', input: 1, cache: 0.1, output: 5, cacheWrite: 1.25 },
  { model: 'claude-opus-4-5', input: 5, cache: 0.5, output: 25, cacheWrite: 6.25 },
  { model: 'claude-sonnet-4-5', input: 3, cache: 0.3, output: 15, cacheWrite: 3.75 },
];

export function modelKey(label) {
  return String(label || '')
    .toLowerCase()
    .replace(/\([^)]*\)/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/(claude-(?:opus|sonnet|haiku)-\d+)\.(\d+)/, '$1-$2')
    .replace(/-+/g, '-');
}

export function normalizeModelKey(rawModel, role = '') {
  const raw = String(rawModel || '').trim();
  if (!raw) return '';
  if (/orchestrator/i.test(raw)) {
    if (role === 'execution' && /^orchestrator\b/i.test(raw)) return 'gemini-4-hydrogen';
    const claude = raw.match(/claude[\s-]*(opus|sonnet|haiku)[\s-]*(\d+)[.-](\d+)/i);
    if (claude) return `claude-${claude[1].toLowerCase()}-${claude[2]}-${claude[3]}`;
    const gVer = raw.match(/gemini[\s-]*(\d+(?:\.\d+)?)[\s-]*(pro|flash-lite|flash)/i);
    if (gVer) return `gemini-${gVer[1]}-${gVer[2].toLowerCase()}`;
    if (/hydrogen/i.test(raw)) return 'gemini-4-hydrogen';
    if (/neon/i.test(raw)) return 'gemini-4-neon';
    if (/argon/i.test(raw)) return 'gemini-4-argon';
    if (/carbon/i.test(raw)) return 'gemini-4-carbon';
    if (role === 'execution') return 'gemini-4-hydrogen';
    return 'gemini-4-carbon';
  }
  return modelKey(raw);
}

export function resolveModelRate(rate, { pricingMode = 'standard', date } = {}) {
  if (!rate) return null;
  const day = date || new Date().toISOString().slice(0, 10);
  const hasScheduled = Boolean(rate.until && rate.next);
  const standard = hasScheduled ? rate.next : rate;
  const promoActive = Boolean(hasScheduled && day < rate.until);
  const active = pricingMode === 'standard' ? standard : (hasScheduled && day >= rate.until ? rate.next : rate);
  return {
    active,
    standard,
    promo: hasScheduled ? rate : null,
    hasScheduled,
    promoActive,
    until: rate.until || null,
  };
}

export function findRateForRequest(request, rates = DEFAULT_RATES) {
  const key = normalizeModelKey(request?.model, request?.role);
  if (!key) return null;
  // Prefer longest prefix match so `gemini-2.5-flash-lite` matches before `gemini-2.5-flash`.
  let best = null;
  for (const rate of rates) {
    if (key === rate.model || key.startsWith(`${rate.model}-`)) {
      if (!best || rate.model.length > best.model.length) {
        best = rate;
      }
    }
  }
  return best;
}

/**
 * Estimate a single generation request cost in USD.
 * Returns `null` when model pricing is unknown.
 */
export function estimateRequestCostUsd(request, rates = DEFAULT_RATES, options = {}) {
  const rate = findRateForRequest(request, rates);
  if (!rate) return null;
  const date = Number.isFinite(request?.timestampMs)
    ? new Date(request.timestampMs).toISOString().slice(0, 10)
    : new Date().toISOString().slice(0, 10);
  const pricingMode = options.pricingMode === 'promo' ? 'promo' : 'standard';
  const resolved = resolveModelRate(rate, { pricingMode, date });
  const active = resolved?.active;
  if (!active) return null;

  const multRaw = Number(options.rateMultiplier);
  const multiplier = Number.isFinite(multRaw) && multRaw > 0 ? multRaw : 1;

  const inputTokens = Math.max(0, Number(request?.inputTokens) || 0);
  const cacheReadTokens = Math.max(0, Number(request?.cacheReadTokens) || 0);
  const outputTokens = Math.max(0, Number(request?.outputTokens) || 0);
  const cacheWriteTokens = Math.max(0, Number(request?.cacheWriteTokens) || 0);

  const usd =
    (inputTokens * active.input +
      cacheReadTokens * active.cache +
      outputTokens * active.output +
      cacheWriteTokens * (active.cacheWrite ?? active.input)) /
    1e6;

  return usd * multiplier;
}
