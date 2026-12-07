/**
 * What: tests for the yearly aggregate built from history, the stats cache and the recent transcripts.
 * Why: every yearly number mixes sources with different coverage; these cases pin which source wins,
 * which days count as exact, and that no number is ever inflated (duplicate cache days, tails past 31/12).
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_IDLE_MS } from '../src/constants';
import { PRICES } from '../src/prices';
import type { HistoryEntry } from '../src/sources/history';
import type { StatsCache } from '../src/sources/stats-cache';
import type { PriceTable } from '../src/types';
import { buildYear, type YearInput } from '../src/year';
import { sampleWrapped } from './helpers/sample-wrapped';

const NOW = Date.parse('2026-10-11T12:00:00Z');
const MIN = 60_000;
const HOUR = 3_600_000;

const at = (
  iso: string,
  project = '/home/me/alpha',
  session: string | null = 's1',
): HistoryEntry => ({
  ts: Date.parse(iso),
  project,
  session,
});

function input(o: Partial<YearInput> = {}): YearInput {
  return {
    year: 2026,
    tz: 'UTC',
    idleMs: DEFAULT_IDLE_MS,
    includeNames: false,
    nowMs: NOW,
    history: [],
    cache: null,
    recent: null,
    prices: PRICES,
    warnings: [],
    ...o,
  };
}

function cache(o: Partial<StatsCache> = {}): StatsCache {
  return {
    dailyActivity: [],
    dailyModelTokens: [],
    modelUsage: {},
    totalSessions: 0,
    totalMessages: 0,
    longestSession: null,
    firstSessionDate: '2026-02-01T09:00:00.000Z',
    lastComputedDate: '2026-10-11',
    hourCounts: new Array<number>(24).fill(0),
    ...o,
  };
}

/** A recent window whose transcripts start on 2026-10-01 10:00 UTC. */
function recent(dayMs: Record<string, number>, totalUsd = 1.25) {
  const w = sampleWrapped();
  return {
    ...w,
    period: {
      ...w.period,
      label: '2026-09-11 .. 2026-10-11',
      firstEventMs: Date.parse('2026-10-01T10:00:00Z'),
    },
    rhythm: { ...w.rhythm, dayMs },
    cost: { ...w.cost, totalUsd },
  };
}

describe('buildYear: prompts, days and rhythm (history only)', () => {
  const history = [
    at('2026-03-02T10:00:00Z'), // Monday
    at('2026-03-03T10:00:00Z'),
    at('2026-03-03T11:00:00Z'),
    at('2026-03-04T10:00:00Z'),
    at('2026-03-04T23:30:00Z'), // 00:30 on Thursday 5 March in Rome
    at('2026-03-10T10:00:00Z'),
  ];

  it('counts days, streaks and buckets in the local time zone', () => {
    const y = buildYear(input({ tz: 'Europe/Rome', history }));
    expect(y.year).toBe(2026);
    expect(y.prompts).toBe(6);
    expect(y.dayPrompts).toEqual({
      '2026-03-02': 1,
      '2026-03-03': 2,
      '2026-03-04': 1,
      '2026-03-05': 1,
      '2026-03-10': 1,
    });
    expect(Object.keys(y.dayPrompts)).toEqual(Object.keys(y.dayPrompts).sort());
    expect(y.activeDays).toBe(5);
    expect(y.longestStreak).toBe(4);
    expect(y.hourPrompts).toHaveLength(24);
    expect(y.hourPrompts[0]).toBe(1);
    expect(y.hourPrompts[11]).toBe(4); // 10:00 UTC = 11:00 in Rome (winter)
    expect(y.weekdayPrompts).toHaveLength(7);
    expect(y.weekdayPrompts[0]).toBe(1);
    expect(y.weekdayPrompts[3]).toBe(1); // the 00:30 prompt is on Thursday
    expect(y.busiestDay).toEqual({ date: '2026-03-03', prompts: 2 });
  });

  it('breaks busiest-day ties toward the older day and has none without prompts', () => {
    const y = buildYear(
      input({ history: [at('2026-05-02T10:00:00Z'), at('2026-05-01T10:00:00Z')] }),
    );
    expect(y.busiestDay).toEqual({ date: '2026-05-01', prompts: 1 });
    expect(buildYear(input()).busiestDay).toBeNull();
  });

  it('ignores entries outside the year', () => {
    const y = buildYear(
      input({
        history: [
          at('2025-12-31T22:00:00Z'),
          at('2026-06-01T10:00:00Z'),
          at('2026-10-11T13:00:00Z'),
        ],
      }),
    );
    expect(y.prompts).toBe(1);
    expect(y.coverage.history).toEqual({ from: '2026-06-01', to: '2026-06-01' });
  });

  it('warns when the history starts after 1 January', () => {
    const warnings: string[] = [];
    const y = buildYear(input({ history, warnings }));
    expect(y.coverage.history).toEqual({ from: '2026-03-02', to: '2026-03-10' });
    expect(warnings).toContain(
      'Prompt history starts on 2026-03-02: earlier days of 2026 are not counted.',
    );
  });
});

describe('buildYear: projects', () => {
  const history = [
    at('2026-03-02T10:00:00Z', '/home/me/beta'),
    at('2026-03-05T10:00:00Z', '/home/me/beta'),
    at('2026-03-03T10:00:00Z', '/home/me/alpha'),
    at('2026-03-04T10:00:00Z', 'C:\\Users\\me\\proj'),
    at('2026-03-04T11:00:00Z', 'C:\\Users\\me\\proj'),
    at('2026-03-06T10:00:00Z', '/srv/a'),
    at('2026-03-06T10:01:00Z', '/srv/b'),
    at('2026-03-06T10:02:00Z', '/srv/c'),
    at('2026-03-06T10:03:00Z', '/'),
  ];

  it('ranks by prompts then path, keeps 5, hides names by default', () => {
    const y = buildYear(input({ history }));
    expect(y.projects.count).toBe(7);
    expect(y.projects.top).toHaveLength(5);
    expect(y.projects.top[0]).toEqual({
      name: 'Project A',
      prompts: 2,
      activeDays: 2,
      firstDay: '2026-03-02',
      lastDay: '2026-03-05',
    });
    expect(y.projects.top.map((p) => p.name)).toEqual([
      'Project A',
      'Project B',
      'Project C',
      'Project D',
      'Project E',
    ]);
    expect(JSON.stringify(y)).not.toContain('beta');
  });

  it('shows the last path segment with --include-names, Windows paths too', () => {
    const y = buildYear(input({ history, includeNames: true }));
    expect(y.projects.top.map((p) => p.name)).toEqual(['beta', 'proj', '/', 'alpha', 'a']);
    expect(y.projects.top[1]).toMatchObject({ prompts: 2, activeDays: 1 });
  });

  it('caps a long project name at 64 characters', () => {
    const long = `/home/me/${'x'.repeat(200)}`;
    const y = buildYear(input({ history: [at('2026-03-02T10:00:00Z', long)], includeNames: true }));
    expect(Array.from(y.projects.top[0].name)).toHaveLength(64);
  });
});

describe('buildYear: active hours', () => {
  const dayMs = {
    '2026-10-01': HOUR, // first transcript day: partial, so estimated instead
    '2026-10-02': 30 * MIN,
    '2026-10-05': 2 * HOUR,
  };
  const history = [
    at('2026-03-02T10:00:00Z'), // estimated: 4 min tail
    at('2026-10-01T10:00:00Z'), // estimated: 2 min + 4 min tail
    at('2026-10-01T10:02:00Z'),
    at('2026-10-05T09:00:00Z'), // exact day: the estimate is not used
  ];

  it('splits exact transcript days from estimated history days', () => {
    const warnings: string[] = [];
    const y = buildYear(input({ history, recent: recent(dayMs), warnings }));
    expect(y.activeHours).toEqual({
      value: 2.7,
      estimated: true,
      exactPart: 2.5,
      estimatedPart: 0.2,
      tailMs: 4 * MIN,
      calibrationDays: 1,
    });
    expect(y.coverage.transcripts).toEqual({ from: '2026-10-02', to: '2026-10-11' });
    expect(warnings).toContain(
      'Hours estimate uses the default tail: only 1 days have both transcripts and prompt history.',
    );
  });

  it('keeps value equal to the rounded sum of its parts', () => {
    const y = buildYear(input({ history, recent: recent(dayMs) }));
    const { value, exactPart, estimatedPart } = y.activeHours;
    expect(value).toBe(Math.round((exactPart + estimatedPart) * 10) / 10);
  });

  it('has no exact days without recent transcripts', () => {
    const y = buildYear(input({ history }));
    expect(y.coverage.transcripts).toBeNull();
    expect(y.activeHours.exactPart).toBe(0);
    expect(y.activeHours.calibrationDays).toBe(0);
  });

  it('does not count the tail that runs past 31 December', () => {
    const y = buildYear(
      input({
        year: 2025,
        idleMs: HOUR,
        history: [
          at('2025-12-31T23:00:00Z'),
          at('2025-12-31T23:59:00Z'), // burst ends 00:03 on 1 January 2026
          at('2026-01-01T10:00:00Z'), // another year: ignored
        ],
      }),
    );
    expect(y.activeHours.estimatedPart).toBe(1);
    expect(y.prompts).toBe(2);
  });
});

describe('buildYear: stats cache', () => {
  const c = cache({
    dailyActivity: [
      { date: '2025-12-31', messageCount: 999, sessionCount: 9, toolCallCount: 99 },
      { date: '2026-03-02', messageCount: 10, sessionCount: 1, toolCallCount: 4 },
      { date: '2026-03-02', messageCount: 12, sessionCount: 1, toolCallCount: 3 }, // duplicate day
      { date: '2026-03-03', messageCount: 5, sessionCount: 2, toolCallCount: 1 },
    ],
    dailyModelTokens: [
      { date: '2025-12-31', tokensByModel: { 'claude-sonnet-5': 1_000_000 } },
      { date: '2026-03-02', tokensByModel: { 'claude-sonnet-5': 100, 'claude-opus-5-5': 0 } },
      { date: '2026-03-02', tokensByModel: { 'claude-sonnet-5': 80 } }, // duplicate day
      {
        date: '2026-03-03',
        tokensByModel: { 'claude-sonnet-5-20260101': 50, 'claude-haiku-5': 500 },
      },
    ],
  });

  it('takes the max of duplicate days, never the sum, and skips other years', () => {
    const y = buildYear(input({ cache: c }));
    expect(y.messages).toBe(17);
    expect(y.sessions).toBe(3);
    expect(y.toolCalls).toBe(5);
    expect(y.modelTokens).toEqual([
      { model: 'claude-haiku-5', family: 'haiku', tokens: 500 },
      { model: 'claude-sonnet-5', family: 'sonnet', tokens: 150 },
    ]);
  });

  it('leaves cache figures null without the cache', () => {
    const y = buildYear(input());
    expect(y.messages).toBeNull();
    expect(y.sessions).toBeNull();
    expect(y.toolCalls).toBeNull();
    expect(y.modelTokens).toEqual([]);
    expect(y.coverage.statsCache).toBeNull();
    expect(y.cost.exactYearUsd).toBeNull();
    expect(y.longestSession).toBeNull();
  });

  it('reports the cache coverage clipped to the year and warns when it stops early', () => {
    const warnings: string[] = [];
    const y = buildYear(
      input({
        cache: cache({ firstSessionDate: '2025-11-01T10:00:00Z', lastComputedDate: '2026-09-30' }),
        warnings,
      }),
    );
    expect(y.coverage.statsCache).toEqual({ from: '2026-01-01', to: '2026-09-30' });
    expect(warnings).toContain(
      'stats-cache.json stops on 2026-09-30: messages, sessions and tool calls after that day are not counted.',
    );
  });

  it('keeps the longest session only when it happened in the year', () => {
    const longestSession = {
      sessionId: 'x',
      timestamp: '2026-03-04T23:30:00Z',
      duration: 5 * HOUR,
      messageCount: 90,
    };
    expect(
      buildYear(input({ tz: 'Europe/Rome', cache: cache({ longestSession }) })).longestSession,
    ).toEqual({ durationMs: 5 * HOUR, messages: 90, date: '2026-03-05' });
    const old = { ...longestSession, timestamp: '2025-06-01T10:00:00Z' };
    expect(buildYear(input({ cache: cache({ longestSession: old }) })).longestSession).toBeNull();
  });
});

describe('buildYear: cost', () => {
  const prices: PriceTable = {
    date: '2026-12-01',
    source: 'test',
    rules: [{ id: 'claude-test-1', price: { in: 1, out: 2, cw5m: 3, cw1h: 4, cr: 0.5 } }],
  };
  const modelUsage = {
    'claude-test-1': {
      inputTokens: 1_000_000,
      outputTokens: 1_000_000,
      cacheReadInputTokens: 2_000_000,
      cacheCreationInputTokens: 1_000_000,
    },
  };

  it('prices the whole cache when all of it falls in the year', () => {
    const y = buildYear(input({ prices, cache: cache({ modelUsage }), recent: recent({}) }));
    expect(y.cost).toEqual({
      exactYearUsd: 7,
      recentUsd: 1.25,
      recentLabel: '2026-09-11 .. 2026-10-11',
    });
  });

  it('is null when the cache starts before the year or ends after it', () => {
    const before = cache({ modelUsage, firstSessionDate: '2025-12-20T10:00:00Z' });
    expect(buildYear(input({ prices, cache: before })).cost.exactYearUsd).toBeNull();
    const after = cache({ modelUsage, lastComputedDate: '2027-01-02' });
    const y = buildYear(input({ prices, cache: after, recent: recent({}, 3.5) }));
    expect(y.cost).toEqual({
      exactYearUsd: null,
      recentUsd: 3.5,
      recentLabel: '2026-09-11 .. 2026-10-11',
    });
  });

  it('warns about models missing from the price table', () => {
    const warnings: string[] = [];
    const usage = {
      ...modelUsage,
      'claude-mystery': {
        inputTokens: 40,
        outputTokens: 60,
        cacheReadInputTokens: 0,
        cacheCreationInputTokens: 0,
      },
    };
    const y = buildYear(input({ prices, cache: cache({ modelUsage: usage }), warnings }));
    expect(y.cost.exactYearUsd).toBe(7);
    expect(warnings).toContain(
      '100 tokens from models missing in the price table were not priced.',
    );
  });
});

describe('buildYear: sources and persona', () => {
  it('names the source of every field and picks a persona', () => {
    const y = buildYear(input({ history: [at('2026-03-02T10:00:00Z')] }));
    expect(y.sources.activeHours).toEqual(['transcripts', 'history']);
    expect(y.sources.messages).toEqual(['statsCache']);
    expect(y.sources.cost).toEqual(['statsCache', 'transcripts']);
    expect(y.sources.persona).toEqual(['history']);
    expect(y.persona.title).toBe('Steady Shipper');
  });
});
