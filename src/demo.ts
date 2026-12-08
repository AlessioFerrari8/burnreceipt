/**
 * What: deterministic fake Events for --demo (screenshots, README images, CI).
 * Why: anyone can see a receipt without transcripts, and CI renders real images
 * with zero private data. Same seed = same events (Math.random cannot be seeded).
 */
import { DAY_MS } from './constants';
import { projectFolder } from './project-name';
import type { HistoryEntry } from './sources/history';
import type { StatsCache } from './sources/stats-cache';
import { localParts } from './time';
import type { Counters, Event } from './types';

/** mulberry32: a tiny public-domain seeded PRNG. Returns numbers in [0, 1). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Real model ids so the demo goes through the real price table.
const MODELS = [
  'claude-opus-5-5',
  'claude-opus-5-5',
  'claude-sonnet-5-5',
  'claude-haiku-4-5-20251001',
];
const TOOLS = [
  'Bash',
  'Bash',
  'Bash',
  'Edit',
  'Edit',
  'Read',
  'Read',
  'Grep',
  'Write',
  'Agent',
  'mcp',
];
const EXTENSIONS = ['ts', 'ts', 'tsx', 'py', 'css', 'md', 'rs'];
// Folder keys and names as the adapter gives them for real folders, so the demo goes through
// the same naming: the key is the encoded path, only the name is ever shown.
const DEMO_HOME = '/home/demo';
const PROJECTS = ['demo-app', 'demo-api', 'demo-site', 'demo-cli'].map((projectName) => ({
  project: projectFolder(`${DEMO_HOME}/${projectName}`),
  projectName,
}));
const HOUR = 3_600_000;

export function demoEvents(seed: number, sinceMs: number, untilMs: number): Event[] {
  const r = rng(seed);
  function pick<T>(xs: T[]): T {
    return xs[Math.floor(r() * xs.length)];
  }
  const events: Event[] = [];
  let messageNo = 0;
  // Fake data: days start at UTC midnight, which is fine for a demo.
  const firstDay = Math.ceil(sinceMs / DAY_MS) * DAY_MS;
  for (let day = firstDay; day < untilMs; day += DAY_MS) {
    if (r() < 0.2) continue; // about one day in five off
    const sessionsToday = 1 + Math.floor(r() * 4);
    for (let s = 0; s < sessionsToday; s++) {
      const session = `demo-${day}-${s}`;
      const { project, projectName } = pick(PROJECTS);
      // Start between 08:00 and 02:00 (next day) so some sessions are late-night.
      let ts = day + (8 + r() * 18) * HOUR;
      const promptCount = 3 + Math.floor(r() * 25);
      for (let p = 0; p < promptCount; p++) {
        const roll = r();
        const counters: Counters =
          roll < 0.1
            ? { continue: 1 }
            : roll < 0.16
              ? { yes: 1 }
              : roll < 0.22
                ? { please: 1 }
                : {};
        const chars = 10 + Math.floor(r() ** 3 * 600); // cubed: mostly short prompts, a long tail
        events.push({
          kind: 'prompt',
          ts,
          session,
          project,
          projectName,
          chars,
          words: Math.max(1, Math.round(chars / 5)),
          counters,
        });
        const turns = 1 + Math.floor(r() * 6);
        for (let t = 0; t < turns; t++) {
          ts += 2_000 + r() * 40_000;
          const sidechain = r() < 0.3;
          events.push({
            kind: 'usage',
            ts,
            session,
            project,
            projectName,
            sidechain,
            id: `demo-msg-${messageNo++}`,
            model: pick(MODELS),
            input: Math.floor(r() * 300),
            output: 50 + Math.floor(r() * 1500),
            cacheWrite5m: Math.floor(r() * 8000),
            cacheWrite1h: 0,
            cacheRead: 20_000 + Math.floor(r() * 150_000),
          });
          const name = pick(TOOLS);
          const isEdit = name === 'Edit' || name === 'Write';
          events.push({
            kind: 'tool',
            ts,
            session,
            project,
            projectName,
            sidechain,
            name,
            ...(name === 'mcp' ? { mcpServer: pick(['github', 'linear']) } : {}),
            ...(isEdit
              ? {
                  fileExt: pick(EXTENSIONS),
                  fileKey: `f${Math.floor(r() * 200)}`,
                  linesAdded: Math.floor(r() * 40),
                  linesRemoved: Math.floor(r() * 10),
                }
              : {}),
          });
          events.push({ kind: 'toolResult', ts: ts + 500, session, isError: r() < 0.03 });
          if (r() < 0.02)
            events.push({ kind: 'phrase', ts, session, counters: { absolutelyRight: 1 } });
        }
        if (r() < 0.01) events.push({ kind: 'apiError', ts, session, status: 429 });
        if (r() < 0.02) events.push({ kind: 'phrase', ts, session, counters: { interrupt: 1 } });
        ts += 30_000 + r() * 240_000; // think time between prompts, mostly under the 5 min idle cut
      }
    }
  }
  return events.filter((e) => e.ts >= sinceMs && e.ts < untilMs);
}

export interface DemoYearSources {
  /** Every fake event of the period: the caller keeps the recent window for aggregate(). */
  events: Event[];
  /** As readHistory returns it: one entry per prompt, sorted by ts, no text. */
  history: HistoryEntry[];
  /** As Claude Code would have computed it from the same events, up to the last day. */
  cache: StatsCache;
}

/**
 * Fake history.jsonl and stats-cache.json for --demo --year, derived from ONE demoEvents call so
 * every scene agrees (the history prompts are the transcript prompts). Days and hours are local
 * to tz, as in the real files. Pure: no I/O and no clock.
 */
export function demoYearSources(
  seed: number,
  sinceMs: number,
  untilMs: number,
  tz: string,
): DemoYearSources {
  const events = demoEvents(seed, sinceMs, untilMs);
  const prompts = events.filter((e) => e.kind === 'prompt');
  // history.jsonl holds the path the session started in, the one the folder key encodes.
  const history: HistoryEntry[] = prompts
    .map((e) => ({ ts: e.ts, project: `${DEMO_HOME}/${e.projectName}`, session: e.session }))
    .sort((a, b) => a.ts - b.ts);

  const dayOf = new Map<number, string>();
  const localDay = (ts: number) => {
    // Many events share a minute: cache the Intl call per minute, it dominates otherwise.
    const minute = Math.floor(ts / 60_000);
    let day = dayOf.get(minute);
    if (day === undefined) {
      day = localParts(ts, tz).date;
      dayOf.set(minute, day);
    }
    return day;
  };
  const activity = new Map<
    string,
    { messageCount: number; sessions: Set<string>; toolCallCount: number }
  >();
  const dayTokens = new Map<string, Record<string, number>>();
  const modelUsage: StatsCache['modelUsage'] = {};
  const spans = new Map<string, { first: number; last: number; messages: number }>();
  let totalMessages = 0;
  for (const e of events) {
    if (e.kind !== 'prompt' && e.kind !== 'usage' && e.kind !== 'tool') continue;
    const date = localDay(e.ts);
    let a = activity.get(date);
    if (!a) {
      a = { messageCount: 0, sessions: new Set(), toolCallCount: 0 };
      activity.set(date, a);
    }
    a.sessions.add(e.session);
    const span = spans.get(e.session) ?? { first: e.ts, last: e.ts, messages: 0 };
    span.first = Math.min(span.first, e.ts);
    span.last = Math.max(span.last, e.ts);
    spans.set(e.session, span);
    if (e.kind === 'tool') {
      a.toolCallCount++;
      continue;
    }
    a.messageCount++;
    span.messages++;
    totalMessages++;
    if (e.kind !== 'usage') continue;
    const cacheWrite = e.cacheWrite5m + e.cacheWrite1h;
    // Like Claude Code: the daily total per model includes cache reads and writes.
    const tokens = e.input + e.output + cacheWrite + e.cacheRead;
    const day = dayTokens.get(date) ?? {};
    day[e.model] = (day[e.model] ?? 0) + tokens;
    dayTokens.set(date, day);
    const u = modelUsage[e.model] ?? {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadInputTokens: 0,
      cacheCreationInputTokens: 0,
    };
    modelUsage[e.model] = u;
    u.inputTokens += e.input;
    u.outputTokens += e.output;
    u.cacheReadInputTokens += e.cacheRead;
    u.cacheCreationInputTokens += cacheWrite;
  }

  // Claude Code counts sessions by the local hour they start in.
  const hourCounts = new Array<number>(24).fill(0);
  let longestSession: StatsCache['longestSession'] = null;
  for (const [sessionId, s] of spans) {
    hourCounts[localParts(s.first, tz).hour]++;
    const duration = s.last - s.first;
    if (!longestSession || duration > longestSession.duration) {
      longestSession = {
        sessionId,
        timestamp: new Date(s.first).toISOString(),
        duration,
        messageCount: s.messages,
      };
    }
  }
  const days = [...activity.keys()].sort();
  const firstTs = events.reduce((min, e) => Math.min(min, e.ts), Number.POSITIVE_INFINITY);
  const cache: StatsCache = {
    dailyActivity: days.map((date) => {
      const a = activity.get(date) as NonNullable<ReturnType<typeof activity.get>>;
      return {
        date,
        messageCount: a.messageCount,
        sessionCount: a.sessions.size,
        toolCallCount: a.toolCallCount,
      };
    }),
    dailyModelTokens: [...dayTokens.keys()]
      .sort()
      .map((date) => ({ date, tokensByModel: dayTokens.get(date) ?? {} })),
    modelUsage,
    totalSessions: spans.size,
    totalMessages,
    longestSession,
    firstSessionDate: events.length > 0 ? new Date(firstTs).toISOString() : null,
    // The demo cache is always up to date: no "stats-cache.json stops on" warning.
    lastComputedDate: localParts(untilMs - 1, tz).date,
    hourCounts,
  };
  return { events, history, cache };
}
