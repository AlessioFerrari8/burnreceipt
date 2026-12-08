import { describe, expect, it } from 'vitest';
import { aggregate } from '../src/aggregate';
import { demoEvents, demoYearSources, rng } from '../src/demo';
import { localParts } from '../src/time';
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

  it('names projects the way real folders are named: an encoded folder key, shown by name', () => {
    const events = demoEvents(42, since, until);
    const keys = new Set(events.flatMap((e) => ('project' in e ? [e.project] : [])));
    expect([...keys].every((k) => k.startsWith('-home-demo-demo-'))).toBe(true);
    const w = aggregate(
      events,
      testOptions({ sinceMs: since, untilMs: until, demo: true, includeNames: true }),
      noSource,
    );
    expect(w.projects.top?.every((p) => /^demo-[a-z]+$/.test(p.name))).toBe(true);
    expect(w.sessions.longest?.project).toMatch(/^demo-[a-z]+$/);
    expect(JSON.stringify(w)).not.toContain('home-demo');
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

describe('demo year sources', () => {
  const tz = 'Europe/Rome';
  const ySince = Date.parse('2025-12-31T23:00:00Z'); // 2026-01-01 00:00 in Rome
  const yUntil = Date.parse('2026-10-11T12:00:00Z');
  const src = demoYearSources(42, ySince, yUntil, tz);

  it('derives history from the prompt events, sorted, with no text', () => {
    const prompts = src.events.filter((e) => e.kind === 'prompt');
    expect(src.history).toHaveLength(prompts.length);
    expect(src.history.length).toBeGreaterThan(1000);
    for (let i = 1; i < src.history.length; i++)
      expect(src.history[i].ts).toBeGreaterThanOrEqual(src.history[i - 1].ts);
    expect(src.history.every((h) => h.text === undefined)).toBe(true);
    expect(src.history.every((h) => h.project.startsWith('/home/demo/demo-'))).toBe(true);
    const sessions = new Set(prompts.map((p) => p.session));
    expect(src.history.every((h) => h.session !== null && sessions.has(h.session))).toBe(true);
  });

  it('builds a stats cache whose totals agree with each other and with the events', () => {
    const c = src.cache;
    const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
    const daily = sum(c.dailyModelTokens.flatMap((d) => Object.values(d.tokensByModel)));
    const byModel = sum(
      Object.values(c.modelUsage).map(
        (u) => u.inputTokens + u.outputTokens + u.cacheReadInputTokens + u.cacheCreationInputTokens,
      ),
    );
    expect(daily).toBe(byModel);
    expect(daily).toBeGreaterThan(0);
    const usage = src.events.filter((e) => e.kind === 'usage');
    const prompts = src.events.filter((e) => e.kind === 'prompt');
    const tools = src.events.filter((e) => e.kind === 'tool');
    expect(c.totalMessages).toBe(usage.length + prompts.length);
    expect(sum(c.dailyActivity.map((d) => d.messageCount))).toBe(c.totalMessages);
    expect(sum(c.dailyActivity.map((d) => d.toolCallCount))).toBe(tools.length);
    expect(c.totalSessions).toBe(new Set(prompts.map((p) => p.session)).size);
    expect(c.hourCounts).toHaveLength(24);
    expect(sum(c.hourCounts)).toBe(c.totalSessions);
    expect(c.longestSession?.duration).toBeGreaterThan(0);
  });

  it('keeps every day inside the period, the cache computed up to its last day', () => {
    const first = localParts(ySince, tz).date;
    const last = localParts(yUntil - 1, tz).date;
    for (const d of [...src.cache.dailyActivity, ...src.cache.dailyModelTokens])
      expect(d.date >= first && d.date <= last).toBe(true);
    expect(src.cache.lastComputedDate).toBe(last);
    const firstSession = Date.parse(src.cache.firstSessionDate ?? '');
    // ISO keeps whole milliseconds; demo timestamps have a fraction.
    expect(firstSession).toBe(Math.floor(Math.min(...src.events.map((e) => e.ts))));
    expect(localParts(firstSession, tz).date >= first).toBe(true);
  });

  it('is deterministic per seed and differs between seeds', () => {
    const again = demoYearSources(42, ySince, yUntil, tz);
    expect(JSON.stringify(again)).toBe(JSON.stringify(src));
    expect(JSON.stringify(demoYearSources(7, ySince, yUntil, tz).cache)).not.toBe(
      JSON.stringify(src.cache),
    );
  });
});
