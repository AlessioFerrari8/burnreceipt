import { describe, expect, it } from 'vitest';
import { aggregate } from '../src/aggregate';
import { demoEvents, rng } from '../src/demo';
import { testOptions } from './helpers/pipeline';

const since = Date.parse('2026-09-11T00:00:00Z');
const until = Date.parse('2026-10-11T00:00:00Z');
const noSource = { files: 0, lines: 0, skippedLines: 0, bytes: 0 };

describe('demo events', () => {
  it('rng is seeded and stays in [0, 1)', () => {
    const a = rng(1);
    const b = rng(1);
    for (let i = 0; i < 1000; i++) {
      const x = a();
      expect(x).toBe(b());
      expect(x >= 0 && x < 1).toBe(true);
    }
  });

  it('is deterministic per seed and differs between seeds', () => {
    expect(JSON.stringify(demoEvents(42, since, until))).toBe(
      JSON.stringify(demoEvents(42, since, until)),
    );
    expect(JSON.stringify(demoEvents(42, since, until))).not.toBe(
      JSON.stringify(demoEvents(7, since, until)),
    );
  });

  it('keeps every event inside the period', () => {
    for (const e of demoEvents(42, since, until)) expect(e.ts >= since && e.ts < until).toBe(true);
  });

  it('produces a believable month', () => {
    const w = aggregate(
      demoEvents(42, since, until),
      testOptions({ sinceMs: since, untilMs: until, demo: true }),
      noSource,
    );
    expect(w.app.demo).toBe(true);
    expect(w.sessions.count).toBeGreaterThan(20);
    expect(w.prompts.count).toBeGreaterThan(100);
    expect(w.activeMs).toBeGreaterThan(10 * 3_600_000);
    expect(w.cost.totalUsd).toBeGreaterThan(1);
    expect(w.cost.unpricedTokens).toBe(0);
    expect(w.tools.top).toHaveLength(5);
    expect(w.counters.continue).toBeGreaterThan(0);
    expect(w.models.map((m) => m.family)).toContain('opus');
    expect(w.rhythm.longestStreak).toBeGreaterThanOrEqual(2);
  });
});
