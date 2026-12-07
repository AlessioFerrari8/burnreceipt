/**
 * What: builds the calendar-year aggregate from prompt history, the stats cache and the
 * transcripts of the last days of the year.
 * Why: transcripts only cover ~30 days, so a year has to mix sources with different coverage
 * (spec §4). Each number states its source, hours are split into exact and estimated parts,
 * and nothing is ever summed twice: a smaller true number beats an inflated one. Pure: no
 * I/O and no clock, time comes from nowMs.
 */
import { projectAlias, streaks } from './aggregate';
import { DAY_MS, DEFAULT_DAYS } from './constants';
import { calibrateTailMs, estimateDayMs } from './estimate-hours';
import { formatCount, truncate } from './format';
import { pickYearPersona } from './persona-year';
import { findPriceRule, modelFamily, normalizeModelId } from './prices';
import type { HistoryEntry } from './sources/history';
import type { StatsCache } from './sources/stats-cache';
import { addDays, localMidnight, localParts } from './time';
import type { DayRange, PriceTable, Wrapped, YearSource, YearStats } from './types';

export interface YearInput {
  year: number;
  tz: string;
  idleMs: number;
  includeNames: boolean;
  nowMs: number;
  /** May hold every entry of the file: buildYear keeps the ones inside the year. */
  history: HistoryEntry[];
  cache: StatsCache | null;
  /** aggregate() of the transcript window (recentWindowSince .. until), null when it is empty. */
  recent: Wrapped | null;
  prices: PriceTable;
  /** Warnings about the yearly figures are appended here. */
  warnings: string[];
}

const HOUR_MS = 3_600_000;
const TOKENS_PER_MTOK = 1_000_000;
const TOP_PROJECTS = 5;
// Same cap as the names in --json: model ids and folder names come from files we do not control.
const MAX_NAME_CHARS = 64;

const round1 = (x: number) => Math.round(x * 10) / 10;
// Round money to 1e-6 USD so float noise never changes the JSON (same rule as aggregate).
const roundUsd = (x: number) => Math.round(x * 1e6) / 1e6;
const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const SOURCES: Record<string, YearSource[]> = {
  activeHours: ['transcripts', 'history'],
  activeDays: ['history'],
  longestStreak: ['history'],
  prompts: ['history'],
  dayPrompts: ['history'],
  hourPrompts: ['history'],
  weekdayPrompts: ['history'],
  busiestDay: ['history'],
  projects: ['history'],
  persona: ['history'],
  messages: ['statsCache'],
  sessions: ['statsCache'],
  toolCalls: ['statsCache'],
  modelTokens: ['statsCache'],
  longestSession: ['statsCache'],
  cost: ['statsCache', 'transcripts'],
};

/** [since, until) of a calendar year in tz; a year in progress ends now (same rule as --month). */
export function yearRange(year: number, tz: string, nowMs: number) {
  const sinceMs = localMidnight(`${year}-01-01`, tz);
  let untilMs = localMidnight(`${year + 1}-01-01`, tz);
  if (sinceMs < nowMs) untilMs = Math.min(untilMs, nowMs);
  return { sinceMs, untilMs };
}

/** Start of the transcript window: the last DEFAULT_DAYS days of the year, never before 1 January. */
export function recentWindowSince(yearSinceMs: number, untilMs: number): number {
  return Math.max(yearSinceMs, untilMs - DEFAULT_DAYS * DAY_MS);
}

/** Every local day from `from` to `to`, both included. */
function daysFrom(from: string, to: string): string[] {
  const days: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) days.push(d);
  return days;
}

/** Last non-empty path segment; Windows paths too, which node:path on POSIX does not split. */
export function projectName(path: string): string {
  const parts = path.split(/[\\/]/).filter((p) => p !== '');
  return truncate(parts[parts.length - 1] ?? path, MAX_NAME_CHARS);
}

interface YearBounds {
  sinceMs: number;
  untilMs: number;
  firstDay: string;
  endDay: string;
}

function hours(entries: HistoryEntry[], input: YearInput, bounds: YearBounds) {
  const { recent, idleMs, tz } = input;
  const { firstDay, endDay } = bounds;
  const exactByDay: Record<string, number> = {};
  let transcripts: YearStats['coverage']['transcripts'] = null;
  if (recent) {
    const since = recentWindowSince(bounds.sinceMs, bounds.untilMs);
    const start = Math.max(since, recent.period.firstEventMs ?? since);
    // The first transcript day is almost always partial (the window starts mid-day, files are
    // deleted one by one), so it goes to the estimate and stays out of the calibration.
    const firstExact = addDays(localParts(start, tz).date, 1);
    if (firstExact <= endDay) {
      for (const d of daysFrom(firstExact, endDay)) exactByDay[d] = recent.rhythm.dayMs[d] ?? 0;
      transcripts = { from: firstExact, to: endDay };
    }
  }
  let exactMs = 0;
  for (const ms of Object.values(exactByDay)) exactMs += ms;

  const { tailMs, days } = calibrateTailMs(entries, exactByDay, idleMs, tz);
  let estimatedMs = 0;
  for (const [d, ms] of Object.entries(estimateDayMs(entries, idleMs, tailMs, tz))) {
    // The tail of a burst late on 31 December runs into next year: not this year's time.
    if (d >= firstDay && d <= endDay && !(d in exactByDay)) estimatedMs += ms;
  }
  const exactPart = round1(exactMs / HOUR_MS);
  const estimatedPart = round1(estimatedMs / HOUR_MS);
  return {
    transcripts,
    calibrationDays: days,
    activeHours: {
      value: round1(exactPart + estimatedPart),
      estimated: true as const,
      exactPart,
      estimatedPart,
      tailMs,
      calibrationDays: days,
    },
  };
}

/** Paths with their entries, most prompts first, ties by path: the order --highlights shares. */
export function rankProjects(entries: HistoryEntry[]): [string, HistoryEntry[]][] {
  const byPath = new Map<string, HistoryEntry[]>();
  for (const e of entries) {
    const list = byPath.get(e.project);
    if (list) list.push(e);
    else byPath.set(e.project, [e]);
  }
  return [...byPath.entries()].sort(
    ([pathA, a], [pathB, b]) => b.length - a.length || byText(pathA, pathB),
  );
}

function projects(entries: HistoryEntry[], input: YearInput, tz: string): YearStats['projects'] {
  const ranked = rankProjects(entries);
  return {
    count: ranked.length,
    top: ranked.slice(0, TOP_PROJECTS).map(([path, list], i) => {
      const days = [...new Set(list.map((e) => localParts(e.ts, tz).date))].sort();
      return {
        name: input.includeNames ? projectName(path) : projectAlias(i),
        prompts: list.length,
        activeDays: days.length,
        firstDay: days[0],
        lastDay: days[days.length - 1],
      };
    }),
  };
}

/** Cache figures of the days inside the year. A day listed twice keeps its max, never the sum. */
function cacheFigures(cache: StatsCache, firstDay: string, endDay: string) {
  const inYear = (d: string) => d >= firstDay && d <= endDay;
  const activity = new Map<string, { messages: number; sessions: number; toolCalls: number }>();
  for (const a of cache.dailyActivity) {
    if (!inYear(a.date)) continue;
    const prev = activity.get(a.date) ?? { messages: 0, sessions: 0, toolCalls: 0 };
    activity.set(a.date, {
      messages: Math.max(prev.messages, a.messageCount),
      sessions: Math.max(prev.sessions, a.sessionCount),
      toolCalls: Math.max(prev.toolCalls, a.toolCallCount),
    });
  }
  let messages = 0;
  let sessions = 0;
  let toolCalls = 0;
  for (const a of activity.values()) {
    messages += a.messages;
    sessions += a.sessions;
    toolCalls += a.toolCalls;
  }

  // date -> normalized model -> tokens. Inside one entry, ids that normalize alike are summed
  // (they are different rows); across duplicate entries of a date, the max wins.
  const tokensByDate = new Map<string, Map<string, number>>();
  for (const entry of cache.dailyModelTokens) {
    if (!inYear(entry.date)) continue;
    const own = new Map<string, number>();
    for (const [model, n] of Object.entries(entry.tokensByModel)) {
      const id = normalizeModelId(model);
      own.set(id, (own.get(id) ?? 0) + n);
    }
    const day = tokensByDate.get(entry.date) ?? new Map<string, number>();
    for (const [id, n] of own) day.set(id, Math.max(day.get(id) ?? 0, n));
    tokensByDate.set(entry.date, day);
  }
  const totals = new Map<string, number>();
  for (const day of tokensByDate.values())
    for (const [id, n] of day) totals.set(id, (totals.get(id) ?? 0) + n);
  const modelTokens = [...totals.entries()]
    .filter(([, n]) => n > 0)
    .sort(([a, x], [b, y]) => y - x || byText(a, b))
    .map(([id, tokens]) => ({
      model: truncate(id, MAX_NAME_CHARS),
      family: modelFamily(id),
      tokens,
    }));
  return { messages, sessions, toolCalls, modelTokens };
}

/**
 * Cost of the whole cache, at base prices. Only meaningful when all of it falls in the year.
 * Not usageCostUsd: summed over a year the tokens would always cross a long-prompt threshold.
 * Cache creation is priced as a 5-minute write, the cheaper one, so the total is never inflated.
 */
function cacheCostUsd(cache: StatsCache, prices: PriceTable, warnings: string[]): number {
  let total = 0;
  let unpriced = 0;
  for (const model of Object.keys(cache.modelUsage).sort()) {
    const u = cache.modelUsage[model];
    const rule = findPriceRule(model, prices);
    if (!rule) {
      unpriced +=
        u.inputTokens + u.outputTokens + u.cacheReadInputTokens + u.cacheCreationInputTokens;
      continue;
    }
    const p = rule.price;
    total +=
      (u.inputTokens * p.in +
        u.outputTokens * p.out +
        u.cacheReadInputTokens * p.cr +
        u.cacheCreationInputTokens * p.cw5m) /
      TOKENS_PER_MTOK;
  }
  if (unpriced > 0) {
    warnings.push(
      `${formatCount(unpriced)} tokens from models missing in the price table were not priced.`,
    );
  }
  return roundUsd(total);
}

function cacheCoverage(cache: StatsCache, tz: string, firstDay: string, endDay: string): DayRange {
  const first = cache.firstSessionDate
    ? localParts(Date.parse(cache.firstSessionDate), tz).date
    : null;
  const last = cache.lastComputedDate;
  if ((first !== null && first > endDay) || (last !== null && last < firstDay)) {
    return { from: null, to: null };
  }
  return {
    from: first === null ? null : first < firstDay ? firstDay : first,
    to: last === null ? null : last > endDay ? endDay : last,
  };
}

export function buildYear(input: YearInput): YearStats {
  const { year, tz, cache, recent, warnings } = input;
  const { sinceMs, untilMs } = yearRange(year, tz, input.nowMs);
  const firstDay = `${year}-01-01`;
  const lastDay = `${year}-12-31`;
  const endDay = localParts(untilMs - 1, tz).date;
  const entries = input.history.filter((e) => e.ts >= sinceMs && e.ts < untilMs);

  // Prompts, days and rhythm: history only.
  const dayCounts: Record<string, number> = {};
  const hourPrompts = new Array<number>(24).fill(0);
  const weekdayPrompts = new Array<number>(7).fill(0);
  for (const e of entries) {
    const local = localParts(e.ts, tz);
    dayCounts[local.date] = (dayCounts[local.date] ?? 0) + 1;
    hourPrompts[local.hour]++;
    weekdayPrompts[local.weekday]++;
  }
  const days = Object.keys(dayCounts).sort();
  const dayPrompts: Record<string, number> = {};
  let busiestDay: YearStats['busiestDay'] = null;
  for (const d of days) {
    dayPrompts[d] = dayCounts[d];
    // Days are sorted, so a strict > keeps the older day on a tie.
    if (!busiestDay || dayCounts[d] > busiestDay.prompts)
      busiestDay = { date: d, prompts: dayCounts[d] };
  }

  const historyCoverage: DayRange = {
    from: days[0] ?? null,
    to: days[days.length - 1] ?? null,
  };
  if (historyCoverage.from !== null && historyCoverage.from > firstDay) {
    warnings.push(
      `Prompt history starts on ${historyCoverage.from}: earlier days of ${year} are not counted.`,
    );
  }

  const h = hours(entries, input, { sinceMs, untilMs, firstDay, endDay });
  if (h.calibrationDays < 5) {
    warnings.push(
      `Hours estimate uses the default tail: only ${h.calibrationDays} days have both transcripts and prompt history.`,
    );
  }

  let figures: ReturnType<typeof cacheFigures> | null = null;
  let statsCache: DayRange | null = null;
  let exactYearUsd: number | null = null;
  let longestSession: YearStats['longestSession'] = null;
  if (cache) {
    figures = cacheFigures(cache, firstDay, endDay);
    statsCache = cacheCoverage(cache, tz, firstDay, endDay);
    if (cache.lastComputedDate !== null && cache.lastComputedDate < endDay) {
      warnings.push(
        `stats-cache.json stops on ${cache.lastComputedDate}: messages, sessions and tool calls after that day are not counted.`,
      );
    }
    const firstSession = cache.firstSessionDate
      ? localParts(Date.parse(cache.firstSessionDate), tz).date
      : null;
    // The cache totals have no dates: they are this year's only if all of the cache is.
    if (
      firstSession !== null &&
      firstSession >= firstDay &&
      cache.lastComputedDate !== null &&
      cache.lastComputedDate <= lastDay
    ) {
      exactYearUsd = cacheCostUsd(cache, input.prices, warnings);
    }
    const ls = cache.longestSession;
    if (ls) {
      const date = localParts(Date.parse(ls.timestamp), tz).date;
      if (date >= firstDay && date <= endDay)
        longestSession = { durationMs: ls.duration, messages: ls.messageCount, date };
    }
  }

  const stats: Omit<YearStats, 'persona'> = {
    year,
    coverage: { history: historyCoverage, statsCache, transcripts: h.transcripts },
    sources: SOURCES,
    activeHours: h.activeHours,
    activeDays: days.length,
    longestStreak: streaks(days, endDay).longest,
    prompts: entries.length,
    messages: figures?.messages ?? null,
    sessions: figures?.sessions ?? null,
    toolCalls: figures?.toolCalls ?? null,
    dayPrompts,
    hourPrompts,
    weekdayPrompts,
    busiestDay,
    projects: projects(entries, input, tz),
    modelTokens: figures?.modelTokens ?? [],
    cost: {
      exactYearUsd,
      recentUsd: recent?.cost.totalUsd ?? null,
      recentLabel: recent?.period.label ?? null,
    },
    longestSession,
  };
  return { ...stats, persona: pickYearPersona(stats) };
}
