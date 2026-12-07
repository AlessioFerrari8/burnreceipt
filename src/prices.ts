/**
 * What: the dated API price table and the cost of one usage event.
 * Why: the receipt shows an API-equivalent value, never a bill (spec §7 stat 4).
 * Prices differ per model version, so we match exact (normalized) model ids and
 * leave unknown models unpriced instead of guessing (plan decision D2).
 */
import type { ModelFamily, ModelPrice, PriceRule, PriceTable, UsageEvent } from './types';

// Column order matches the official table: base input, 5m cache write, 1h cache write, cache hit, output.
const p = (input: number, cw5m: number, cw1h: number, cr: number, out: number): ModelPrice => ({
  in: input,
  out,
  cw5m,
  cw1h,
  cr,
});

// Prices are quoted in USD per million tokens (MTok) on the official page.
const TOKENS_PER_MTOK = 1_000_000;

// Source: https://platform.claude.com/docs/en/about-claude/pricing (fetched 2026-12-07).
// USD per million tokens. Fast-mode/data-residency multipliers are ignored (approximate by design).
export const PRICES: PriceTable = {
  date: '2026-12-07',
  source: 'https://platform.claude.com/docs/en/about-claude/pricing',
  rules: [
    { id: 'claude-fable-5-2', price: p(8, 10, 16, 0.2, 40) },
    { id: 'claude-mythos-5-2', price: p(8, 10, 16, 0.2, 40) },
    { id: 'claude-fable-5-1', price: p(10, 12.5, 20, 0.25, 50) },
    { id: 'claude-mythos-5-1', price: p(10, 12.5, 20, 0.25, 50) },
    { id: 'claude-fable-5', price: p(10, 12.5, 20, 1, 50) },
    { id: 'claude-mythos-5', price: p(10, 12.5, 20, 1, 50) },
    { id: 'claude-opus-5-5', price: p(4, 5, 8, 0.2, 20) },
    { id: 'claude-opus-5', price: p(5, 6.25, 10, 0.5, 25) },
    { id: 'claude-opus-4-8', price: p(5, 6.25, 10, 0.5, 25) },
    { id: 'claude-opus-4-7', price: p(5, 6.25, 10, 0.5, 25) },
    { id: 'claude-opus-4-6', price: p(5, 6.25, 10, 0.5, 25) },
    { id: 'claude-opus-4-5', price: p(5, 6.25, 10, 0.5, 25) },
    { id: 'claude-opus-4-1', price: p(15, 18.75, 30, 1.5, 75) },
    { id: 'claude-opus-4', price: p(15, 18.75, 30, 1.5, 75) },
    { id: 'claude-sonnet-5-5', price: p(2, 2.5, 4, 0.1, 10) },
    { id: 'claude-sonnet-5', price: p(2, 2.5, 4, 0.2, 10) },
    { id: 'claude-sonnet-4-6', price: p(3, 3.75, 6, 0.3, 15) },
    { id: 'claude-sonnet-4-5', price: p(3, 3.75, 6, 0.3, 15) },
    { id: 'claude-sonnet-4', price: p(3, 3.75, 6, 0.3, 15) },
    {
      id: 'claude-haiku-5-5',
      price: p(0.1, 0.125, 0.2, 0.01, 0.5),
      // Official table: separate row "for prompts over 100,000 tokens".
      longPrompt: { overTokens: 100_000, price: p(0.5, 0.625, 1, 0.05, 2.5) },
    },
    { id: 'claude-haiku-4-5', price: p(1, 1.25, 2, 0.1, 5) },
    // Old naming scheme (claude-3-5-haiku-YYYYMMDD) for Haiku 3.5.
    { id: 'claude-3-5-haiku', price: p(0.8, 1, 1.6, 0.08, 4) },
    { id: 'claude-haiku-3-5', price: p(0.8, 1, 1.6, 0.08, 4) },
  ],
};

/** Strip decorations so 'us.anthropic.claude-x-20250101-v1:0' and 'claude-x[1m]' become 'claude-x'. */
export function normalizeModelId(model: string): string {
  let id = model.toLowerCase().trim();
  id = id.replace(/\[.*\]$/, ''); // context-window tag, e.g. [1m]
  id = id.replace(/^.*anthropic\./, ''); // Bedrock region/vendor prefix
  id = id.replace(/-v\d+(:\d+)?$/, ''); // Bedrock version suffix
  id = id.replace(/@.*$/, ''); // Vertex snapshot suffix
  id = id.replace(/-\d{8}$/, ''); // dated snapshot, e.g. -20251001 (YYYYMMDD = 8 digits)
  return id;
}

export function findPriceRule(model: string, table: PriceTable): PriceRule | null {
  const id = normalizeModelId(model);
  return table.rules.find((r) => r.id === id) ?? null;
}

export function usageCostUsd(u: UsageEvent, table: PriceTable): number | null {
  const rule = findPriceRule(u.model, table);
  if (!rule) return null;
  const promptTokens = u.input + u.cacheWrite5m + u.cacheWrite1h + u.cacheRead;
  const price =
    rule.longPrompt && promptTokens > rule.longPrompt.overTokens
      ? rule.longPrompt.price
      : rule.price;
  return (
    (u.input * price.in +
      u.output * price.out +
      u.cacheWrite5m * price.cw5m +
      u.cacheWrite1h * price.cw1h +
      u.cacheRead * price.cr) /
    TOKENS_PER_MTOK
  );
}

/** Families are only for the model-mix line, so a substring match is enough. */
export function modelFamily(model: string): ModelFamily {
  const m = model.toLowerCase();
  if (m.includes('opus')) return 'opus';
  if (m.includes('sonnet')) return 'sonnet';
  if (m.includes('haiku')) return 'haiku';
  if (m.includes('fable')) return 'fable';
  return 'other';
}

function readPrice(v: unknown, where: string): ModelPrice {
  const o = (typeof v === 'object' && v !== null ? v : {}) as Record<string, unknown>;
  const out = {} as ModelPrice;
  for (const k of ['in', 'out', 'cw5m', 'cw1h', 'cr'] as const) {
    const n = o[k];
    if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) {
      throw new Error(`${where}: price.${k} must be a number >= 0 (USD per million tokens)`);
    }
    out[k] = n;
  }
  return out;
}

/** Validate a --prices JSON file (same shape as PRICES; source optional). */
export function loadPriceTable(json: unknown): PriceTable {
  const o = (typeof json === 'object' && json !== null ? json : {}) as Record<string, unknown>;
  if (typeof o.date !== 'string' || o.date === '')
    throw new Error('missing "date" (e.g. "2026-12-01")');
  if (!Array.isArray(o.rules)) throw new Error('missing "rules" array');
  const rules: PriceRule[] = o.rules.map((r: unknown, i: number) => {
    const rule = (typeof r === 'object' && r !== null ? r : {}) as Record<string, unknown>;
    if (typeof rule.id !== 'string' || rule.id === '') throw new Error(`rules[${i}]: missing "id"`);
    return { id: normalizeModelId(rule.id), price: readPrice(rule.price, `rules[${i}]`) };
  });
  return { date: o.date, source: typeof o.source === 'string' ? o.source : 'user file', rules };
}

export function mergePriceTables(base: PriceTable, override: PriceTable): PriceTable {
  const overridden = new Set(override.rules.map((r) => r.id));
  return {
    date: override.date,
    source: override.source,
    rules: [...override.rules, ...base.rules.filter((r) => !overridden.has(r.id))],
  };
}
