/**
 * What: every shared type of the app, in one file.
 * Why: the pipeline is discover -> read -> aggregate -> render, and these types
 * are the contracts between the stages. Event carries no free text: that is
 * the privacy boundary (spec §5.3), visible right here in the types.
 */

/** Fixed-vocabulary habit counters (spec §7 stat 11). Never arbitrary phrases. */
export type CounterId = 'continue' | 'yes' | 'please' | 'thanks' | 'interrupt' | 'absolutelyRight';
export const COUNTER_IDS: CounterId[] = [
  'continue',
  'yes',
  'please',
  'thanks',
  'interrupt',
  'absolutelyRight',
];
export type Counters = Partial<Record<CounterId, number>>;

/** Any timestamped line not covered by another kind: feeds active time only. */
export interface TickEvent {
  kind: 'tick';
  ts: number;
  session: string;
}
/** One per message id (deduped, the streaming line with the max output_tokens). ts = epoch ms UTC. */
export interface UsageEvent {
  kind: 'usage';
  ts: number;
  session: string;
  project: string;
  sidechain: boolean;
  id: string;
  model: string;
  input: number;
  output: number;
  cacheWrite5m: number;
  cacheWrite1h: number;
  cacheRead: number;
}
/** name is normalized: Task -> Agent, mcp__server__tool -> 'mcp'. fileKey is a hash, never the path. */
export interface ToolEvent {
  kind: 'tool';
  ts: number;
  session: string;
  project: string;
  sidechain: boolean;
  name: string;
  mcpServer?: string;
  fileExt?: string;
  fileKey?: string;
  linesAdded?: number;
  linesRemoved?: number;
}
export interface ToolResultEvent {
  kind: 'toolResult';
  ts: number;
  session: string;
  isError: boolean;
}
/** A prompt typed by a human (rule in spec §7 stat 10). Only lengths and counters survive. */
export interface PromptEvent {
  kind: 'prompt';
  ts: number;
  session: string;
  project: string;
  chars: number;
  words: number;
  counters: Counters;
}
/** Counter-only event: assistant phrases ("you're absolutely right") and interruptions. */
export interface PhraseEvent {
  kind: 'phrase';
  ts: number;
  session: string;
  counters: Counters;
}
/** `<synthetic>` assistant lines: rate limits (429), server errors. */
export interface ApiErrorEvent {
  kind: 'apiError';
  ts: number;
  session: string;
  status?: number;
}

export type Event =
  | TickEvent
  | UsageEvent
  | ToolEvent
  | ToolResultEvent
  | PromptEvent
  | PhraseEvent
  | ApiErrorEvent;

export type ModelFamily = 'opus' | 'sonnet' | 'haiku' | 'fable' | 'other';
/** USD per million tokens, same columns as the official pricing table. */
export interface ModelPrice {
  in: number;
  out: number;
  cw5m: number;
  cw1h: number;
  cr: number;
}
/** longPrompt: a different price when the prompt (input + cache) exceeds overTokens (Haiku 5.5). */
export interface PriceRule {
  id: string;
  price: ModelPrice;
  longPrompt?: { overTokens: number; price: ModelPrice };
}
export interface PriceTable {
  date: string;
  source: string;
  rules: PriceRule[];
}

export interface Options {
  sinceMs: number;
  untilMs: number; // period [since, until)
  idleMs: number; // gaps longer than this are not active time
  tz: string; // IANA timezone for hours/days/streaks
  includeNames: boolean; // opt-in: project and MCP server names in the output
  planUsdPerMonth?: number; // --plan
  prices: PriceTable;
  demo: boolean; // fake data: the receipt says DEMO DATA
}

export interface SourceFile {
  path: string;
  size: number;
  mtimeMs: number;
  projectKey: string;
  isSubagent: boolean;
}
export interface DiscoverOptions {
  configDir: string;
  sinceMs: number;
}
/** Mutable counters filled while reading (D3). */
export interface SourceStats {
  files: number;
  lines: number;
  skippedLines: number;
  bytes: number;
}

export interface AgentAdapter {
  id: string;
  displayName: string;
  /** List the files this adapter WOULD read (stat only, no content). Powers --dry-run/--list-files. */
  discover(opts: DiscoverOptions): Promise<SourceFile[]>;
  /** Stream normalized events from one file. Must never yield raw text. */
  read(file: SourceFile, stats: SourceStats): AsyncIterable<Event>;
}

export interface SessionStats {
  id: string;
  project: string; // project = alias ("Project A") unless includeNames
  startMs: number;
  endMs: number;
  activeMs: number; // gap-based within the session
  prompts: number;
  outputTokens: number;
  toolCalls: number;
}

export interface Wrapped {
  app: { name: string; version: string; demo: boolean };
  period: {
    sinceMs: number;
    untilMs: number;
    label: string;
    startDay: string;
    endDay: string; // local YYYY-MM-DD, inclusive
    firstEventMs: number | null;
    retentionLimited: boolean;
  };
  source: SourceStats;
  activeMs: number;
  wallClockMs: number;
  sessions: { count: number; longest: SessionStats | null; medianActiveMs: number };
  prompts: { count: number; medianChars: number; typedChars: number };
  tokens: {
    input: number;
    output: number;
    cacheWrite: number;
    cacheRead: number;
    outputPerTypedToken: number | null;
  };
  models: { family: ModelFamily; share: number; output: number; costUsd: number | null }[];
  cost: {
    totalUsd: number;
    unpricedTokens: number;
    priceTableDate: string;
    planUsd: number | null;
    vsPlan: number | null;
  };
  tools: {
    top: { name: string; calls: number }[];
    total: number;
    errorRate: number;
    mcp: { servers: number; calls: number; names?: string[] };
  };
  subagents: { calls: number; share: number };
  edits: {
    linesAdded: number;
    linesRemoved: number;
    files: number;
    languages: { ext: string; share: number }[];
  };
  rhythm: {
    hourMs: number[]; // 24 entries, local hour
    weekdayMs: number[]; // 7 entries, index 0 = Monday
    dayMs: Record<string, number>; // local 'YYYY-MM-DD' -> active ms, keys sorted
    busiestHour: number;
    busiestDay: string;
    lateNightSessions: number;
    longestStreak: number;
    currentStreak: number;
    activeDays: number;
  };
  counters: Record<CounterId, number>;
  apiErrors: { total: number; rateLimits: number };
  projects: { count: number; top?: { name: string; activeMs: number }[] };
  persona: { title: string; reason: string };
  warnings: string[];
}
