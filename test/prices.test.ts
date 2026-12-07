/**
 * What: tests for the dated official price table and per-event cost.
 * Why: prices are matched by exact normalized model id, unknown models stay unpriced
 * (plan D2), and a user --prices file extends the built-in table (plan D13).
 */
import { describe, expect, it } from 'vitest';
import {
  findPriceRule,
  loadPriceTable,
  mergePriceTables,
  modelFamily,
  normalizeModelId,
  PRICES,
  usageCostUsd,
} from '../src/prices';
import type { UsageEvent } from '../src/types';

const usage = (model: string, t: Partial<UsageEvent> = {}): UsageEvent => ({
  kind: 'usage',
  ts: 0,
  session: 's',
  project: 'p',
  sidechain: false,
  id: 'm',
  model,
  input: 0,
  output: 0,
  cacheWrite5m: 0,
  cacheWrite1h: 0,
  cacheRead: 0,
  ...t,
});

describe('prices', () => {
  it('has a dated official snapshot with finite prices', () => {
    expect(PRICES.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(PRICES.source).toBe('https://platform.claude.com/docs/en/about-claude/pricing');
    expect(PRICES.rules.length).toBe(23);
    for (const r of PRICES.rules)
      for (const v of Object.values(r.price)) expect(Number.isFinite(v)).toBe(true);
  });

  it('normalizes Bedrock, Vertex, dated and [1m] ids', () => {
    expect(normalizeModelId('claude-haiku-4-5-20251001')).toBe('claude-haiku-4-5');
    expect(normalizeModelId('us.anthropic.claude-sonnet-4-5-20250929-v1:0')).toBe(
      'claude-sonnet-4-5',
    );
    expect(normalizeModelId('claude-opus-4-1@20250805')).toBe('claude-opus-4-1');
    expect(normalizeModelId('claude-opus-4-6[1m]')).toBe('claude-opus-4-6');
    expect(normalizeModelId('Claude-Opus-5-5')).toBe('claude-opus-5-5');
  });

  it('finds exact versions and does not confuse opus-5 with opus-5-5', () => {
    expect(findPriceRule('claude-opus-5-5', PRICES)?.price.out).toBe(20);
    expect(findPriceRule('claude-opus-5', PRICES)?.price.out).toBe(25);
  });

  it('returns null for unknown models (they are reported as unpriced, never guessed)', () => {
    expect(findPriceRule('claude-unknown-9', PRICES)).toBeNull();
    expect(findPriceRule('claude-opus-5-6', PRICES)).toBeNull();
    expect(findPriceRule('<synthetic>', PRICES)).toBeNull();
    expect(usageCostUsd(usage('gpt-9', { output: 1000 }), PRICES)).toBeNull();
  });

  it('computes cost per MTok for every token kind', () => {
    const u = usage('claude-opus-5-5', {
      input: 1e6,
      output: 1e6,
      cacheWrite5m: 1e6,
      cacheWrite1h: 1e6,
      cacheRead: 1e6,
    });
    expect(usageCostUsd(u, PRICES)).toBeCloseTo(4 + 20 + 5 + 8 + 0.2, 10);
  });

  it('uses the long-prompt tier for Haiku 5.5 above 100k prompt tokens', () => {
    const short = usage('claude-haiku-5-5', { input: 50_000, output: 1e6 });
    const long = usage('claude-haiku-5-5', { input: 50_000, cacheRead: 60_000, output: 1e6 });
    expect(usageCostUsd(short, PRICES)).toBeCloseTo(0.05 * 0.1 + 0.5, 10);
    expect(usageCostUsd(long, PRICES)).toBeCloseTo(0.05 * 0.5 + 0.06 * 0.05 + 2.5, 10);
  });

  it('prices Fable 5.2 and Mythos 5.2 (table of 2026-12-07)', () => {
    for (const id of ['claude-fable-5-2', 'claude-mythos-5-2']) {
      const u = usage(id, { input: 1e6, cacheRead: 1e6, output: 1e6 });
      expect(usageCostUsd(u, PRICES)).toBeCloseTo(8 + 0.2 + 40, 10);
    }
  });

  it('maps models to families by substring', () => {
    expect(modelFamily('claude-opus-5-5')).toBe('opus');
    expect(modelFamily('claude-sonnet-4-5-20250929')).toBe('sonnet');
    expect(modelFamily('claude-haiku-4-5-20251001')).toBe('haiku');
    expect(modelFamily('claude-fable-5-1')).toBe('fable');
    expect(modelFamily('claude-mythos-5')).toBe('other');
    expect(modelFamily('<synthetic>')).toBe('other');
  });

  it('loads and merges a user price file (same id replaces, new id extends)', () => {
    const user = loadPriceTable({
      date: '2026-12-01',
      rules: [
        { id: 'claude-opus-5-5', price: { in: 1, out: 2, cw5m: 3, cw1h: 4, cr: 5 } },
        { id: 'claude-unknown-9', price: { in: 1, out: 1, cw5m: 1, cw1h: 1, cr: 1 } },
      ],
    });
    const merged = mergePriceTables(PRICES, user);
    expect(merged.date).toBe('2026-12-01');
    expect(findPriceRule('claude-opus-5-5', merged)?.price.out).toBe(2);
    expect(findPriceRule('claude-unknown-9', merged)).not.toBeNull();
    expect(findPriceRule('claude-sonnet-5-5', merged)?.price.out).toBe(10);
  });

  it('rejects a malformed price file with a readable message', () => {
    expect(() => loadPriceTable({ rules: [] })).toThrow(/date/);
    expect(() =>
      loadPriceTable({ date: '2026-01-01', rules: [{ id: 'x', price: { in: -1 } }] }),
    ).toThrow(/price/);
  });
});
