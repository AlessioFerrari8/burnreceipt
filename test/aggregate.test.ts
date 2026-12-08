import { describe, expect, it } from 'vitest';
import { aggregate, median, projectAlias, streaks } from '../src/aggregate';
import type { Event, SourceStats, UsageEvent, Wrapped } from '../src/types';
import { FIXTURE_EXPECTED, PERIOD, PROJECT_MAIN, writeFixtureTree } from './helpers/fixture';
import { readEvents, testOptions, tmpDir } from './helpers/pipeline';

const noSource: SourceStats = { files: 0, lines: 0, skippedLines: 0, bytes: 0 };
const T = Date.parse('2026-10-01T10:00:00Z');
const MIN = 60_000;
const usage = (o: Partial<UsageEvent>): UsageEvent => ({
  kind: 'usage',
  ts: T,
  session: 's1',
  project: 'p1',
  sidechain: false,
  id: 'm1',
  model: 'claude-opus-5-5',
  input: 0,
  output: 0,
  cacheWrite5m: 0,
  cacheWrite1h: 0,
  cacheRead: 0,
  ...o,
});
const prompt = (ts: number, session = 's1', project = 'p1', projectName?: string): Event => ({
  kind: 'prompt',
  ts,
  session,
  project,
  ...(projectName === undefined ? {} : { projectName }),
  chars: 10,
  words: 2,
  counters: {},
});

function nonFinite(v: unknown, path = '$'): string[] {
  if (typeof v === 'number') return Number.isFinite(v) ? [] : [path];
  if (Array.isArray(v)) return v.flatMap((x, i) => nonFinite(x, `${path}[${i}]`));
  if (v && typeof v === 'object')
    return Object.entries(v).flatMap(([k, x]) => nonFinite(x, `${path}.${k}`));
  return [];
}

async function fixtureWrapped(o: Parameters<typeof testOptions>[0] = {}): Promise<Wrapped> {
  const root = tmpDir();
  writeFixtureTree(root);
  const { events, stats } = await readEvents(root);
  return aggregate(events, testOptions(o), stats);
}

describe('helpers', () => {
  it('median', () => {
    expect([median([]), median([3, 1, 2]), median([4, 1, 3, 2])]).toEqual([0, 2, 2.5]);
  });
  it('projectAlias', () => {
    expect([projectAlias(0), projectAlias(25), projectAlias(26)]).toEqual([
      'Project A',
      'Project Z',
      'Project 27',
    ]);
  });
  it('streaks', () => {
    expect(streaks(['2026-10-01', '2026-10-02', '2026-10-04'], '2026-10-05')).toEqual({
      longest: 2,
      current: 1,
    });
    expect(streaks(['2026-10-01', '2026-10-02'], '2026-10-10')).toEqual({ longest: 2, current: 0 });
    expect(streaks([], '2026-10-10')).toEqual({ longest: 0, current: 0 });
  });
});

describe('aggregate on hand-built events', () => {
  it('keeps only events inside [since, until)', () => {
    const w = aggregate(
      [prompt(PERIOD.sinceMs - 1), prompt(PERIOD.sinceMs), prompt(PERIOD.untilMs)],
      testOptions(),
      noSource,
    );
    expect(w.prompts.count).toBe(1);
  });

  it('dedups the same message id across files keeping the max output', () => {
    const w = aggregate(
      [usage({ output: 100 }), usage({ output: 300 }), prompt(T)],
      testOptions(),
      noSource,
    );
    expect(w.tokens.output).toBe(300);
  });

  it('hides project and MCP names unless includeNames', () => {
    const key = '-home-me-secret-client';
    const events: Event[] = [
      prompt(T, 's1', key, 'secret-client'),
      prompt(T + MIN, 's1', key, 'secret-client'),
      {
        kind: 'tool',
        ts: T + MIN,
        session: 's1',
        project: key,
        projectName: 'secret-client',
        sidechain: false,
        name: 'mcp',
        mcpServer: 'internal-crm',
      },
    ];
    const hidden = aggregate(events, testOptions(), noSource);
    expect(JSON.stringify(hidden)).not.toMatch(/secret-client|internal-crm|home-me/);
    expect(hidden.sessions.longest?.project).toBe('Project A');
    const shown = aggregate(events, testOptions({ includeNames: true }), noSource);
    expect(shown.projects.top?.[0].name).toBe('secret-client');
    expect(shown.sessions.longest?.project).toBe('secret-client');
    expect(shown.tools.mcp.names).toEqual(['internal-crm']);
    expect(JSON.stringify(shown)).not.toContain(key);
  });

  it('never shows a folder key: a project with no proven folder name keeps its alias', () => {
    const named = '-home-me-alpha';
    const unknown = '-home-me-secret-folder';
    const events: Event[] = [
      prompt(T, 's1', unknown),
      prompt(T + MIN, 's1', unknown),
      prompt(T + 2 * MIN, 's1', unknown),
      prompt(T + 10 * MIN, 's2', named, 'alpha'),
    ];
    const w = aggregate(events, testOptions({ includeNames: true }), noSource);
    expect(w.projects.top?.map((p) => p.name)).toEqual(['Project A', 'alpha']);
    expect(w.sessions.longest?.project).toBe('Project A');
    expect(JSON.stringify(w)).not.toMatch(/home-me|secret-folder/);
  });

  it('picks the folder name of the earliest event when one folder has two names', () => {
    // "/home/me/my.app" and "/home/me/my-app" both encode to the same folder.
    const key = '-home-me-my-app';
    const events = [prompt(T + MIN, 's1', key, 'my-app'), prompt(T, 's1', key, 'my.app')];
    const w = aggregate(events, testOptions({ includeNames: true }), noSource);
    expect(w.projects.top?.[0].name).toBe('my.app');
    const reversed = aggregate(
      [...events].reverse(),
      testOptions({ includeNames: true }),
      noSource,
    );
    expect(reversed.projects.top?.[0].name).toBe('my.app');
  });

  it('caps the raw session id that reaches the output', () => {
    const longId = 'x'.repeat(500);
    const w = aggregate([prompt(T, longId), prompt(T + MIN, longId)], testOptions(), noSource);
    expect(w.sessions.longest?.id.length).toBe(64);
  });

  it('handles a month with zero tokens', () => {
    const w = aggregate([prompt(T), prompt(T + MIN)], testOptions(), noSource);
    expect(w.tokens).toEqual({
      input: 0,
      output: 0,
      cacheWrite: 0,
      cacheRead: 0,
      outputPerTypedToken: 0,
    });
    expect(w.cost.totalUsd).toBe(0);
    expect(w.models).toEqual([]);
    expect(nonFinite(w)).toEqual([]);
  });

  it('warns when more than 1% of lines were skipped', () => {
    const w = aggregate([prompt(T)], testOptions(), {
      files: 1,
      lines: 100,
      skippedLines: 2,
      bytes: 1,
    });
    expect(w.warnings.join('\n')).toMatch(/2 of 100 lines/);
  });

  it('flags limited retention for --all', () => {
    const w = aggregate([prompt(T)], testOptions({ sinceMs: 0 }), noSource);
    expect(w.period.retentionLimited).toBe(true);
    expect(w.period.startDay).toBe('2026-10-01');
    expect(w.warnings.join('\n')).toMatch(/cleanupPeriodDays/);
  });

  it('computes value vs plan', () => {
    const w = aggregate(
      [usage({ output: 1000 }), prompt(T)],
      testOptions({ planUsdPerMonth: 0.01 }),
      noSource,
    );
    expect(w.cost.planUsd).toBe(0.01);
    expect(w.cost.vsPlan).toBeCloseTo(2, 10); // 1000 output tokens * $20/MTok = $0.02
  });
});

describe('aggregate on the synthetic fixture', () => {
  it('matches the hand-computed totals', async () => {
    const w = await fixtureWrapped();
    const { tokens } = w;
    expect({
      input: tokens.input,
      output: tokens.output,
      cacheWrite: tokens.cacheWrite,
      cacheRead: tokens.cacheRead,
    }).toEqual(FIXTURE_EXPECTED.tokens);
    expect(tokens.outputPerTypedToken).toBeCloseTo(1850 / (52 / 4), 10);
    expect(w.sessions.count).toBe(FIXTURE_EXPECTED.sessions);
    expect(w.prompts).toEqual({ count: 4, medianChars: 8.5, typedChars: 52 });
    expect(w.activeMs).toBe(FIXTURE_EXPECTED.activeMs);
    expect(w.sessions.longest?.activeMs).toBe(FIXTURE_EXPECTED.sessionActiveMs.s1);
    expect(w.tools.total).toBe(FIXTURE_EXPECTED.toolCalls);
    expect(w.tools.errorRate).toBeCloseTo(1 / 3, 10);
    expect(w.tools.mcp).toEqual({ servers: 1, calls: 1 });
    expect(w.subagents.calls).toBe(1);
    expect(w.subagents.share).toBeCloseTo(300 / 1850, 10);
    expect(w.edits).toEqual({
      linesAdded: 7,
      linesRemoved: 2,
      files: 2,
      languages: [{ ext: 'ts', share: 1 }],
    });
    expect(w.counters).toEqual(FIXTURE_EXPECTED.counters);
    expect(w.apiErrors).toEqual({ total: 1, rateLimits: 1 });
    expect(w.projects.count).toBe(FIXTURE_EXPECTED.projects);
    expect(w.source.skippedLines).toBe(FIXTURE_EXPECTED.skippedLines);
    expect(w.persona.title).toBe('Conductor'); // 1 Agent call for 4 prompts
  });

  it('prices the fixture and reports unpriced tokens', async () => {
    const w = await fixtureWrapped();
    expect(w.cost.totalUsd).toBeCloseTo(FIXTURE_EXPECTED.costUsd, 8);
    expect(w.cost.unpricedTokens).toBe(FIXTURE_EXPECTED.unpricedTokens);
    expect(w.models.find((m) => m.family === 'other')?.costUsd).toBeNull();
    expect(w.models.map((m) => m.family)).toEqual(['opus', 'haiku', 'sonnet', 'other']);
    expect(w.warnings.join('\n')).toMatch(/not priced/);
  });

  it('computes the rhythm in UTC', async () => {
    const w = await fixtureWrapped();
    expect(w.rhythm.hourMs[10]).toBe(225_000);
    expect(w.rhythm.hourMs[23]).toBe(120_000);
    expect(w.rhythm.weekdayMs[3]).toBe(225_000); // Thursday
    expect(w.rhythm.weekdayMs[4]).toBe(120_000); // Friday
    expect(w.rhythm.dayMs).toEqual({ '2026-10-01': 225_000, '2026-10-02': 120_000 });
    expect([w.rhythm.busiestHour, w.rhythm.busiestDay]).toEqual([10, 'Thu']);
    expect([
      w.rhythm.longestStreak,
      w.rhythm.currentStreak,
      w.rhythm.activeDays,
      w.rhythm.lateNightSessions,
    ]).toEqual([2, 0, 2, 0]);
    expect(w.period.label).toBe('2026-09-11 .. 2026-10-10');
  });

  it('counts a late-night session in Europe/Rome but not in UTC', async () => {
    const w = await fixtureWrapped({ tz: 'Europe/Rome' });
    expect(w.rhythm.lateNightSessions).toBe(1); // 23:30 UTC = 01:30 in Rome
    expect(Object.keys(w.rhythm.dayMs)).toEqual(['2026-10-01', '2026-10-03']);
    expect(w.rhythm.longestStreak).toBe(1);
  });

  it('uses local days in Pacific/Auckland (UTC+13)', async () => {
    const w = await fixtureWrapped({ tz: 'Pacific/Auckland' });
    expect(Object.keys(w.rhythm.dayMs)).toEqual(['2026-10-01', '2026-10-03']);
    expect(w.rhythm.hourMs[23]).toBe(225_000);
    expect(w.rhythm.hourMs[12]).toBe(120_000);
  });

  it('hides names by default and shows them with includeNames', async () => {
    const hidden = JSON.stringify(await fixtureWrapped());
    for (const s of ['secret', 'acme', 'side-project', 'github', 'login'])
      expect(hidden).not.toContain(s);
    const shown = await fixtureWrapped({ includeNames: true });
    expect(shown.projects.top?.map((p) => p.name)).toEqual(['secret-client-acme', 'side-project']);
    expect(shown.sessions.longest?.project).toBe('secret-client-acme');
    expect(shown.tools.mcp.names).toEqual(['github']);
    // The encoded folder holds the whole path, user name included: it never reaches the output.
    expect(JSON.stringify(shown)).not.toMatch(new RegExp(`${PROJECT_MAIN}|home-user|/home/`));
  });

  it('is deterministic and independent of event order', async () => {
    const root = tmpDir();
    writeFixtureTree(root);
    const { events, stats } = await readEvents(root);
    const shuffled = [...events];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = (i * 7919) % (i + 1); // fixed pseudo-shuffle, no Math.random in tests
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    expect(JSON.stringify(aggregate(shuffled, testOptions(), stats))).toBe(
      JSON.stringify(aggregate(events, testOptions(), stats)),
    );
  });
});
