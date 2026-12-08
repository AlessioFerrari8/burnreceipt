/**
 * What: turns the list of normalized Events into the Wrapped summary (every number we show).
 * Why: it is a pure function, no I/O and no clock, so the same events always give
 * byte-identical JSON; that makes it testable and trustworthy. The definition of
 * every statistic is in spec §7; comments point to the matching item.
 */
import { activeGaps } from './active-time';
import {
  APP_NAME,
  CHARS_PER_TOKEN,
  DAY_MS,
  NIGHT_END_HOUR,
  RETENTION_DAYS,
  SKIPPED_WARN_RATIO,
  VERSION,
} from './constants';
import { formatCount } from './format';
import { pickPersona } from './persona';
import { modelFamily, usageCostUsd } from './prices';
import { addDays, daysBetween, localParts, WEEKDAY_NAMES } from './time';
import {
  COUNTER_IDS,
  type CounterId,
  type Event,
  type ModelFamily,
  type Options,
  type PromptEvent,
  type SessionStats,
  type SourceStats,
  type UsageEvent,
  type Wrapped,
} from './types';
import { isCodeExt } from './vocab';

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0);
// Round money to 1e-6 USD so float noise never changes the JSON.
const roundUsd = (x: number) => Math.round(x * 1e6) / 1e6;
// sessionId comes raw from the transcript (normally a 36-char UUID); 64 matches the adapter's
// cap on tool names, so a malformed file cannot push an unbounded string into the output.
const MAX_SESSION_ID_CHARS = 64;

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

export function projectAlias(index: number): string {
  return index < 26 ? `Project ${String.fromCharCode(65 + index)}` : `Project ${index + 1}`;
}

/** Streaks of consecutive local days. The current streak is alive only if it reaches today or yesterday. */
export function streaks(days: string[], todayKey: string): { longest: number; current: number } {
  let longest = 0;
  let run = 0;
  let prev: string | null = null;
  for (const day of [...new Set(days)].sort()) {
    run = prev !== null && daysBetween(prev, day) === 1 ? run + 1 : 1;
    longest = Math.max(longest, run);
    prev = day;
  }
  const alive = prev !== null && (prev === todayKey || prev === addDays(todayKey, -1));
  return { longest, current: alive ? run : 0 };
}

/**
 * Folder key -> name. Two paths can share a folder ("my.app" and "my-app" both encode to
 * "my-app"): the earliest event wins, then the smaller name, whatever the event order.
 */
function folderNamesOf(events: Event[]): Map<string, string> {
  const best = new Map<string, { name: string; ts: number }>();
  for (const e of events) {
    if (!('projectName' in e) || !e.projectName) continue;
    const prev = best.get(e.project);
    if (!prev || e.ts < prev.ts || (e.ts === prev.ts && e.projectName < prev.name))
      best.set(e.project, { name: e.projectName, ts: e.ts });
  }
  return new Map([...best].map(([key, { name }]) => [key, name]));
}

function indexOfMax(xs: number[]): number {
  let best = 0;
  for (let i = 1; i < xs.length; i++) if (xs[i] > xs[best]) best = i;
  return best;
}

interface SessionAcc {
  ts: number[];
  project: string;
  projectTs: number;
  prompts: number;
  output: number;
  tools: number;
  firstPromptTs: number;
}

export function aggregate(allEvents: Event[], opts: Options, source: SourceStats): Wrapped {
  const events = allEvents.filter((e) => e.ts >= opts.sinceMs && e.ts < opts.untilMs);
  const warnings: string[] = [];

  // Usage: dedup across files by message id (spec §12 safety net for resumed sessions), then
  // sort by id so float sums happen in the same order whatever the input order.
  const usageById = new Map<string, UsageEvent>();
  for (const e of events) {
    if (e.kind !== 'usage') continue;
    const prev = usageById.get(e.id);
    if (!prev || e.output > prev.output) usageById.set(e.id, e);
  }
  const usage = [...usageById.values()].sort((a, b) => byText(a.id, b.id));

  // Stat 1: active time on ONE global timeline, so parallel sessions are not counted twice.
  let firstEventMs: number | null = null;
  let lastEventMs: number | null = null;
  for (const e of events) {
    if (firstEventMs === null || e.ts < firstEventMs) firstEventMs = e.ts;
    if (lastEventMs === null || e.ts > lastEventMs) lastEventMs = e.ts;
  }
  const hourMs = new Array<number>(24).fill(0);
  const weekdayMs = new Array<number>(7).fill(0);
  const dayTotals: Record<string, number> = {};
  let activeMs = 0;
  for (const gap of activeGaps(
    events.map((e) => e.ts),
    opts.idleMs,
  )) {
    activeMs += gap.ms;
    const local = localParts(gap.startMs, opts.tz); // a gap is credited to the hour/day where it starts (stat 8)
    hourMs[local.hour] += gap.ms;
    weekdayMs[local.weekday] += gap.ms;
    dayTotals[local.date] = (dayTotals[local.date] ?? 0) + gap.ms;
  }
  const dayMs: Record<string, number> = {};
  for (const key of Object.keys(dayTotals).sort()) dayMs[key] = dayTotals[key];

  // Stat 2: sessions = distinct sessionId; each gets its own gap-based active time.
  const sessionAcc = new Map<string, SessionAcc>();
  const accFor = (id: string): SessionAcc => {
    let acc = sessionAcc.get(id);
    if (!acc) {
      acc = {
        ts: [],
        project: '',
        projectTs: Number.POSITIVE_INFINITY,
        prompts: 0,
        output: 0,
        tools: 0,
        firstPromptTs: Number.POSITIVE_INFINITY,
      };
      sessionAcc.set(id, acc);
    }
    return acc;
  };
  for (const e of events) {
    const acc = accFor(e.session);
    acc.ts.push(e.ts);
    // A session belongs to the project of its earliest event that has one (ties: alphabetical, for determinism).
    if (
      'project' in e &&
      e.project &&
      (e.ts < acc.projectTs || (e.ts === acc.projectTs && e.project < acc.project))
    ) {
      acc.project = e.project;
      acc.projectTs = e.ts;
    }
    if (e.kind === 'prompt') {
      acc.prompts++;
      acc.firstPromptTs = Math.min(acc.firstPromptTs, e.ts);
    }
    if (e.kind === 'tool') acc.tools++;
  }
  for (const u of usage) accFor(u.session).output += u.output;

  const sessionStats: SessionStats[] = [];
  const projectActive = new Map<string, number>();
  for (const [id, acc] of sessionAcc) {
    let startMs = Number.POSITIVE_INFINITY;
    let endMs = Number.NEGATIVE_INFINITY;
    for (const t of acc.ts) {
      startMs = Math.min(startMs, t);
      endMs = Math.max(endMs, t);
    }
    const active = sum(activeGaps(acc.ts, opts.idleMs).map((g) => g.ms));
    sessionStats.push({
      id,
      project: acc.project,
      startMs,
      endMs,
      activeMs: active,
      prompts: acc.prompts,
      outputTokens: acc.output,
      toolCalls: acc.tools,
    });
    if (acc.project) projectActive.set(acc.project, (projectActive.get(acc.project) ?? 0) + active);
  }
  // Projects are named "Project A, B, ..." by decreasing active time unless the user opts in (stat 12).
  // Opted in, a project shows its folder name; the folder key holds the whole path, user name
  // included, so a project whose name no line proved keeps its alias.
  const projectRank = [...projectActive.entries()].sort(
    (a, b) => b[1] - a[1] || byText(a[0], b[0]),
  );
  const folderNames = opts.includeNames ? folderNamesOf(events) : new Map<string, string>();
  const shownName = new Map(
    projectRank.map(([key], i) => [key, folderNames.get(key) ?? projectAlias(i)]),
  );
  // Stat 2: "longest" = most active time, not the widest wall-clock span.
  sessionStats.sort((a, b) => b.activeMs - a.activeMs || byText(a.id, b.id));
  const top = sessionStats[0];
  const longest = top
    ? {
        ...top,
        id: top.id.slice(0, MAX_SESSION_ID_CHARS),
        project: shownName.get(top.project) ?? '',
      }
    : null;

  // Stat 10: human prompts, median length (long tail, so not the mean).
  const prompts = events.filter((e): e is PromptEvent => e.kind === 'prompt');
  const typedChars = sum(prompts.map((p) => p.chars));

  // Stats 3-5: tokens, API-equivalent cost, model mix.
  let input = 0;
  let output = 0;
  let cacheWrite = 0;
  let cacheRead = 0;
  let sidechainOutput = 0;
  let totalUsd = 0;
  let unpricedTokens = 0;
  const families = new Map<ModelFamily, { output: number; cost: number; priced: boolean }>();
  for (const u of usage) {
    input += u.input;
    output += u.output;
    cacheWrite += u.cacheWrite5m + u.cacheWrite1h;
    cacheRead += u.cacheRead;
    if (u.sidechain) sidechainOutput += u.output;
    const family = modelFamily(u.model);
    const row = families.get(family) ?? { output: 0, cost: 0, priced: false };
    families.set(family, row);
    row.output += u.output;
    const cost = usageCostUsd(u, opts.prices);
    if (cost === null) {
      unpricedTokens += u.input + u.output + u.cacheWrite5m + u.cacheWrite1h + u.cacheRead;
    } else {
      totalUsd += cost;
      row.cost += cost;
      row.priced = true;
    }
  }
  const models = [...families.entries()]
    .map(([family, r]) => ({
      family,
      share: output > 0 ? r.output / output : 0,
      output: r.output,
      costUsd: r.priced ? roundUsd(r.cost) : null,
    }))
    .sort((a, b) => b.output - a.output || byText(a.family, b.family));

  // Stats 6, 7, 9: tools, subagents, edits.
  const toolCounts = new Map<string, number>();
  const mcpServers = new Set<string>();
  const editedFiles = new Set<string>();
  const extCounts = new Map<string, number>();
  let mcpCalls = 0;
  let agentCalls = 0;
  let linesAdded = 0;
  let linesRemoved = 0;
  let toolResults = 0;
  let toolErrors = 0;
  for (const e of events) {
    if (e.kind === 'toolResult') {
      toolResults++;
      if (e.isError) toolErrors++;
    }
    if (e.kind !== 'tool') continue;
    toolCounts.set(e.name, (toolCounts.get(e.name) ?? 0) + 1);
    if (e.name === 'mcp') {
      mcpCalls++;
      if (e.mcpServer) mcpServers.add(e.mcpServer);
    }
    if (e.name === 'Agent') agentCalls++;
    if (e.linesAdded !== undefined || e.linesRemoved !== undefined) {
      linesAdded += e.linesAdded ?? 0;
      linesRemoved += e.linesRemoved ?? 0;
      if (e.fileKey) editedFiles.add(e.fileKey);
      if (e.fileExt && isCodeExt(e.fileExt))
        extCounts.set(e.fileExt, (extCounts.get(e.fileExt) ?? 0) + 1);
    }
  }
  const toolTotal = sum([...toolCounts.values()]);
  const extTotal = sum([...extCounts.values()]);
  const subagentShare = output > 0 ? sidechainOutput / output : 0;

  // Stat 8: rhythm (local timezone).
  const todayKey = localParts(opts.untilMs - 1, opts.tz).date;
  const promptDays = prompts.map((p) => localParts(p.ts, opts.tz).date);
  const streak = streaks(promptDays, todayKey);
  let lateNightSessions = 0;
  for (const acc of sessionAcc.values()) {
    if (
      acc.firstPromptTs !== Number.POSITIVE_INFINITY &&
      localParts(acc.firstPromptTs, opts.tz).hour < NIGHT_END_HOUR
    )
      lateNightSessions++;
  }

  // Stat 11: counters.
  const counters = Object.fromEntries(COUNTER_IDS.map((id) => [id, 0])) as Record<
    CounterId,
    number
  >;
  for (const e of events) {
    if (e.kind !== 'prompt' && e.kind !== 'phrase') continue;
    for (const id of COUNTER_IDS) counters[id] += e.counters[id] ?? 0;
  }

  // Stat 12: API errors (429 = rate limit).
  const apiErrorEvents = events.filter((e) => e.kind === 'apiError');
  const rateLimits = apiErrorEvents.filter((e) => e.kind === 'apiError' && e.status === 429).length;

  // Period and warnings.
  const effectiveSince = opts.sinceMs > 0 ? opts.sinceMs : (firstEventMs ?? opts.sinceMs);
  const startDay = localParts(effectiveSince, opts.tz).date;
  const periodDays = (opts.untilMs - opts.sinceMs) / DAY_MS;
  const retentionLimited =
    firstEventMs !== null && periodDays > RETENTION_DAYS && firstEventMs - opts.sinceMs > DAY_MS;
  if (retentionLimited && firstEventMs !== null) {
    warnings.push(
      `Data starts on ${localParts(firstEventMs, opts.tz).date}: Claude Code deletes transcripts after cleanupPeriodDays (default 30). Raise it in ~/.claude/settings.json to keep more history.`,
    );
  }
  if (source.lines > 0 && source.skippedLines / source.lines > SKIPPED_WARN_RATIO) {
    warnings.push(
      `${source.skippedLines} of ${source.lines} lines could not be read and were skipped.`,
    );
  }
  if (unpricedTokens > 0) {
    warnings.push(
      `${formatCount(unpricedTokens)} tokens from models missing in the price table were not priced.`,
    );
  }

  const plan = opts.planUsdPerMonth ?? null;
  const persona = pickPersona({
    activeMs,
    nightMs: sum(hourMs.slice(0, NIGHT_END_HOUR)),
    weekendMs: weekdayMs[5] + weekdayMs[6],
    subagentShare,
    agentCalls,
    prompts: prompts.length,
    longestSessionMs: longest?.activeMs ?? 0,
    medianSessionMs: median(sessionStats.map((s) => s.activeMs)),
    sessions: sessionStats.length,
  });

  return {
    app: { name: APP_NAME, version: VERSION, demo: opts.demo },
    period: {
      sinceMs: opts.sinceMs,
      untilMs: opts.untilMs,
      label: `${startDay} .. ${todayKey}`,
      startDay,
      endDay: todayKey,
      firstEventMs,
      retentionLimited,
    },
    source: { ...source },
    activeMs,
    wallClockMs: firstEventMs !== null && lastEventMs !== null ? lastEventMs - firstEventMs : 0,
    sessions: {
      count: sessionStats.length,
      longest,
      medianActiveMs: median(sessionStats.map((s) => s.activeMs)),
    },
    prompts: {
      count: prompts.length,
      medianChars: median(prompts.map((p) => p.chars)),
      typedChars,
    },
    tokens: {
      input,
      output,
      cacheWrite,
      cacheRead,
      // "the model wrote N times more than you" (stat 10): typed chars converted to rough tokens.
      outputPerTypedToken: typedChars > 0 ? output / (typedChars / CHARS_PER_TOKEN) : null,
    },
    models,
    cost: {
      totalUsd: roundUsd(totalUsd),
      unpricedTokens,
      priceTableDate: opts.prices.date,
      planUsd: plan,
      vsPlan: plan && plan > 0 ? totalUsd / plan : null,
    },
    tools: {
      top: [...toolCounts.entries()]
        .sort((a, b) => b[1] - a[1] || byText(a[0], b[0]))
        .slice(0, 5)
        .map(([name, calls]) => ({ name, calls })),
      total: toolTotal,
      errorRate: toolResults > 0 ? toolErrors / toolResults : 0,
      mcp: {
        servers: mcpServers.size,
        calls: mcpCalls,
        ...(opts.includeNames ? { names: [...mcpServers].sort() } : {}),
      },
    },
    subagents: { calls: agentCalls, share: subagentShare },
    edits: {
      linesAdded,
      linesRemoved,
      files: editedFiles.size,
      languages: [...extCounts.entries()]
        .sort((a, b) => b[1] - a[1] || byText(a[0], b[0]))
        .slice(0, 5)
        .map(([ext, n]) => ({ ext, share: n / extTotal })),
    },
    rhythm: {
      hourMs,
      weekdayMs,
      dayMs,
      busiestHour: indexOfMax(hourMs),
      busiestDay: WEEKDAY_NAMES[indexOfMax(weekdayMs)],
      lateNightSessions,
      longestStreak: streak.longest,
      currentStreak: streak.current,
      activeDays: new Set(promptDays).size,
    },
    counters,
    apiErrors: { total: apiErrorEvents.length, rateLimits },
    projects: {
      count: projectActive.size,
      ...(opts.includeNames
        ? {
            top: projectRank.slice(0, 5).map(([key, ms], i) => ({
              name: shownName.get(key) ?? projectAlias(i),
              activeMs: ms,
            })),
          }
        : {}),
    },
    persona,
    warnings,
  };
}
