/**
 * What: two hand-written Wrapped objects: a realistic month and a zero-token month.
 * Why: render and terminal tests must not depend on the parser or aggregate,
 * so those tasks can be built and tested in parallel.
 */
import { APP_NAME, VERSION } from '../../src/constants';
import type { Wrapped } from '../../src/types';

const HOUR = 3_600_000;
const MIN = 60_000;

export function sampleWrapped(): Wrapped {
  const dayMs: Record<string, number> = {};
  for (let d = 12; d <= 30; d++) dayMs[`2026-09-${d}`] = ((d * 7) % 5) * HOUR;
  for (let d = 1; d <= 11; d++)
    dayMs[`2026-10-${String(d).padStart(2, '0')}`] = ((d * 3) % 6) * HOUR;
  return {
    app: { name: APP_NAME, version: VERSION, demo: false },
    period: {
      sinceMs: Date.parse('2026-09-12T00:00:00Z'),
      untilMs: Date.parse('2026-10-12T00:00:00Z'),
      label: '2026-09-12 .. 2026-10-11',
      startDay: '2026-09-12',
      endDay: '2026-10-11',
      firstEventMs: Date.parse('2026-09-12T08:03:00Z'),
      retentionLimited: false,
    },
    source: { files: 577, lines: 111_700, skippedLines: 14, bytes: 622_000_000 },
    activeMs: 70 * HOUR + 36 * MIN,
    wallClockMs: 29 * 24 * HOUR,
    sessions: {
      count: 118,
      longest: {
        id: 's-longest',
        project: 'Project A',
        startMs: Date.parse('2026-10-03T09:00:00Z'),
        endMs: Date.parse('2026-10-03T17:40:00Z'),
        activeMs: 6 * HOUR + 12 * MIN,
        prompts: 61,
        outputTokens: 1_200_000,
        toolCalls: 2_400,
      },
      medianActiveMs: 17 * MIN,
    },
    prompts: { count: 543, medianChars: 58, typedChars: 153_000 },
    tokens: {
      input: 1_900_000,
      output: 11_700_000,
      cacheWrite: 98_000_000,
      cacheRead: 2_970_000_000,
      outputPerTypedToken: 305.9,
    },
    models: [
      { family: 'opus', share: 0.61, output: 7_137_000, costUsd: 1100 },
      { family: 'sonnet', share: 0.33, output: 3_861_000, costUsd: 420 },
      { family: 'haiku', share: 0.06, output: 702_000, costUsd: 32 },
    ],
    cost: {
      totalUsd: 1552,
      unpricedTokens: 0,
      priceTableDate: '2026-10-11',
      planUsd: null,
      vsPlan: null,
    },
    tools: {
      top: [
        { name: 'Bash', calls: 14_000 },
        { name: 'Edit', calls: 3_100 },
        { name: 'Read', calls: 2_500 },
        { name: 'Agent', calls: 375 },
        { name: 'mcp', calls: 120 },
      ],
      total: 21_200,
      errorRate: 0.028,
      mcp: { servers: 2, calls: 120 },
    },
    subagents: { calls: 375, share: 0.42 },
    edits: {
      linesAdded: 158_000,
      linesRemoved: 9_400,
      files: 640,
      languages: [
        { ext: 'ts', share: 0.54 },
        { ext: 'java', share: 0.2 },
        { ext: 'py', share: 0.12 },
        { ext: 'css', share: 0.08 },
        { ext: 'rs', share: 0.06 },
      ],
    },
    rhythm: {
      hourMs: Array.from({ length: 24 }, (_, h) =>
        h >= 9 ? ((h % 5) + 1) * HOUR : h < 3 ? HOUR : 0,
      ),
      weekdayMs: [12, 11, 9, 14, 10, 8, 6].map((x) => x * HOUR),
      dayMs,
      busiestHour: 22,
      busiestDay: 'Thu',
      lateNightSessions: 9,
      longestStreak: 26,
      currentStreak: 26,
      activeDays: 27,
    },
    counters: { continue: 87, yes: 30, please: 12, thanks: 9, interrupt: 12, absolutelyRight: 41 },
    apiErrors: { total: 75, rateLimits: 5 },
    projects: { count: 11 },
    persona: { title: 'Night Owl', reason: '31% of your active time was between midnight and 5am' },
    warnings: [],
  };
}

/** A month with one prompt and no tokens at all: every division must survive zeros. */
export function zeroWrapped(): Wrapped {
  const w = sampleWrapped();
  return {
    ...w,
    source: { files: 1, lines: 2, skippedLines: 0, bytes: 300 },
    activeMs: 0,
    wallClockMs: 0,
    sessions: {
      count: 1,
      longest: {
        ...(w.sessions.longest as NonNullable<Wrapped['sessions']['longest']>),
        activeMs: 0,
        prompts: 1,
        outputTokens: 0,
        toolCalls: 0,
      },
      medianActiveMs: 0,
    },
    prompts: { count: 1, medianChars: 5, typedChars: 5 },
    tokens: { input: 0, output: 0, cacheWrite: 0, cacheRead: 0, outputPerTypedToken: 0 },
    models: [],
    cost: {
      totalUsd: 0,
      unpricedTokens: 0,
      priceTableDate: '2026-10-11',
      planUsd: null,
      vsPlan: null,
    },
    tools: { top: [], total: 0, errorRate: 0, mcp: { servers: 0, calls: 0 } },
    subagents: { calls: 0, share: 0 },
    edits: { linesAdded: 0, linesRemoved: 0, files: 0, languages: [] },
    rhythm: {
      hourMs: new Array(24).fill(0),
      weekdayMs: new Array(7).fill(0),
      dayMs: {},
      busiestHour: 0,
      busiestDay: 'Mon',
      lateNightSessions: 0,
      longestStreak: 1,
      currentStreak: 0,
      activeDays: 1,
    },
    counters: { continue: 0, yes: 0, please: 0, thanks: 0, interrupt: 0, absolutelyRight: 0 },
    apiErrors: { total: 0, rateLimits: 0 },
    projects: { count: 1 },
    persona: { title: 'Steady Hand', reason: 'No extremes: a steady month with the agent' },
  };
}
