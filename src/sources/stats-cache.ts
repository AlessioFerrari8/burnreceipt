/**
 * What: reads Claude Code's own stats-cache.json (version 5) and validates it field by field.
 * Why: the file is a second data source for the yearly view (spec §4) and its layout belongs to
 * Claude Code, so it can drift. Anything unusable is dropped with a warning, never thrown, and the
 * warnings name the file only, never its path (the JSON output can be shared).
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

export interface StatsCache {
  dailyActivity: {
    date: string;
    messageCount: number;
    sessionCount: number;
    toolCallCount: number;
  }[];
  dailyModelTokens: { date: string; tokensByModel: Record<string, number> }[];
  modelUsage: Record<
    string,
    {
      inputTokens: number;
      outputTokens: number;
      cacheReadInputTokens: number;
      cacheCreationInputTokens: number;
    }
  >;
  totalSessions: number;
  totalMessages: number;
  longestSession: {
    sessionId: string;
    timestamp: string;
    /** milliseconds */
    duration: number;
    messageCount: number;
  } | null;
  /** Full ISO timestamp as stored; the consumer converts it to a local day. */
  firstSessionDate: string | null;
  /** The day the cache was last computed (YYYY-MM-DD): the cache stops there, not at today. */
  lastComputedDate: string | null;
  /** 24 entries, hours without activity are 0. Hours are in Claude Code's own time zone. */
  hourCounts: number[];
}

const FILE = 'stats-cache.json';
const EXPECTED_VERSION = 5;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
// Unlike the adapter, an invalid number is not turned into 0: the entry is dropped.
const num = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined;
const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const isoOrNull = (v: unknown): string | null =>
  typeof v === 'string' && Number.isFinite(Date.parse(v)) ? v : null;

function parseActivity(v: unknown): StatsCache['dailyActivity'][number] | undefined {
  if (!isObj(v) || !isDay(v.date)) return undefined;
  const messageCount = num(v.messageCount);
  const sessionCount = num(v.sessionCount);
  const toolCallCount = num(v.toolCallCount);
  if (messageCount === undefined || sessionCount === undefined || toolCallCount === undefined) {
    return undefined;
  }
  return { date: v.date, messageCount, sessionCount, toolCallCount };
}

function parseLongestSession(v: unknown): StatsCache['longestSession'] {
  if (!isObj(v)) return null;
  const sessionId = str(v.sessionId);
  const timestamp = isoOrNull(v.timestamp);
  const duration = num(v.duration);
  const messageCount = num(v.messageCount);
  if (sessionId === undefined || timestamp === null) return null;
  if (duration === undefined || messageCount === undefined) return null;
  return { sessionId, timestamp, duration, messageCount };
}

function parseHours(v: Obj): number[] {
  const hours = new Array<number>(24).fill(0);
  for (const [key, value] of Object.entries(v)) {
    const h = /^\d{1,2}$/.test(key) ? Number(key) : -1;
    const n = num(value);
    if (h >= 0 && h <= 23 && n !== undefined) hours[h] = n;
  }
  return hours;
}

export async function readStatsCache(
  claudeDir: string,
  warnings: string[],
): Promise<StatsCache | null> {
  let text: string;
  try {
    text = await readFile(join(claudeDir, FILE), 'utf8');
  } catch {
    warnings.push(`${FILE} not found or unreadable: yearly figures from the cache omitted.`);
    return null;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    warnings.push(`${FILE} is not valid JSON: yearly figures from the cache omitted.`);
    return null;
  }
  if (!isObj(raw)) {
    warnings.push(`${FILE} has an unexpected layout: yearly figures from the cache omitted.`);
    return null;
  }
  if (raw.version !== EXPECTED_VERSION) {
    const found = raw.version === undefined ? 'no version' : `version ${String(raw.version)}`;
    warnings.push(
      `${FILE} has ${found}, expected ${EXPECTED_VERSION}: yearly figures from the cache omitted.`,
    );
    return null;
  }
  const totalSessions = num(raw.totalSessions);
  const totalMessages = num(raw.totalMessages);
  if (
    !Array.isArray(raw.dailyActivity) ||
    !Array.isArray(raw.dailyModelTokens) ||
    !isObj(raw.modelUsage) ||
    !isObj(raw.hourCounts) ||
    totalSessions === undefined ||
    totalMessages === undefined
  ) {
    warnings.push(`${FILE} has an unexpected layout: yearly figures from the cache omitted.`);
    return null;
  }

  let dropped = 0;

  const dailyActivity: StatsCache['dailyActivity'] = [];
  for (const entry of raw.dailyActivity) {
    const a = parseActivity(entry);
    if (a) dailyActivity.push(a);
    else dropped++;
  }

  const dailyModelTokens: StatsCache['dailyModelTokens'] = [];
  for (const entry of raw.dailyModelTokens) {
    if (!isObj(entry) || !isDay(entry.date) || !isObj(entry.tokensByModel)) {
      dropped++;
      continue;
    }
    const tokensByModel: Record<string, number> = {};
    for (const [model, value] of Object.entries(entry.tokensByModel)) {
      const n = num(value);
      if (n === undefined) dropped++;
      else tokensByModel[model] = n;
    }
    dailyModelTokens.push({ date: entry.date, tokensByModel });
  }

  const modelUsage: StatsCache['modelUsage'] = {};
  for (const [model, entry] of Object.entries(raw.modelUsage)) {
    const inputTokens = isObj(entry) ? num(entry.inputTokens) : undefined;
    const outputTokens = isObj(entry) ? num(entry.outputTokens) : undefined;
    const cacheReadInputTokens = isObj(entry) ? num(entry.cacheReadInputTokens) : undefined;
    const cacheCreationInputTokens = isObj(entry) ? num(entry.cacheCreationInputTokens) : undefined;
    if (
      inputTokens === undefined ||
      outputTokens === undefined ||
      cacheReadInputTokens === undefined ||
      cacheCreationInputTokens === undefined
    ) {
      dropped++;
      continue;
    }
    // webSearchRequests, costUSD, contextWindow and maxOutputTokens are left out on purpose:
    // prices are computed by this tool, never taken from the cache.
    modelUsage[model] = {
      inputTokens,
      outputTokens,
      cacheReadInputTokens,
      cacheCreationInputTokens,
    };
  }

  if (dropped > 0) {
    warnings.push(`${FILE}: ${dropped} malformed ${dropped === 1 ? 'entry' : 'entries'} skipped.`);
  }

  return {
    dailyActivity,
    dailyModelTokens,
    modelUsage,
    totalSessions,
    totalMessages,
    longestSession: parseLongestSession(raw.longestSession),
    firstSessionDate: isoOrNull(raw.firstSessionDate),
    lastComputedDate: isDay(raw.lastComputedDate) ? raw.lastComputedDate : null,
    hourCounts: parseHours(raw.hourCounts),
  };
}
