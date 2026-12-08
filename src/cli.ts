/**
 * What: command-line parsing (pure) and, from Task 16, the main() that runs the pipeline.
 * Why: parseCli() takes argv plus a context object (env, clock, home dir) and
 * returns a plain config, so every flag rule is unit-tested without spawning a process.
 */
import { readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { claudeCode } from './adapters/claude-code';
import { aggregate } from './aggregate';
import {
  APP_NAME,
  APP_TAGLINE,
  DAY_MS,
  DEFAULT_DAYS,
  DEFAULT_IDLE_MS,
  DEFAULT_OUT_DIR,
  MAX_DAYS,
  NPX_COMMAND,
  REPO_URL,
  VERSION,
} from './constants';
import { demoEvents, demoYearSources } from './demo';
import { isUserError, userError } from './errors';
import { truncate } from './format';
import { buildHighlights } from './highlights';
import { openFile } from './open';
import { writeOutputs } from './output';
import { loadPriceTable, mergePriceTables, PRICES } from './prices';
import { type HistoryEntry, readHistory } from './sources/history';
import { readStatsCache, type StatsCache } from './sources/stats-cache';
import { summary } from './term';
import { addDays, isValidTimeZone, localMidnight, localParts, systemTimeZone } from './time';
import type {
  AgentAdapter,
  Event,
  Options,
  PriceTable,
  SourceFile,
  SourceStats,
  Wrapped,
} from './types';
import { buildYear, recentWindowSince, yearRange } from './year';

export interface CliContext {
  env: Record<string, string | undefined>;
  nowMs: number;
  isTTY: boolean;
  homeDir: string;
  systemTz: string;
}
export type CliMode = 'run' | 'json' | 'dryRun' | 'listFiles' | 'highlights' | 'help' | 'version';
export interface CliConfig {
  mode: CliMode;
  demo: boolean;
  seed: number;
  outDir: string;
  open: boolean;
  color: boolean;
  claudeDir: string;
  pricesFile: string | null;
  periodKind: 'days' | 'month' | 'year' | 'all';
  sinceMs: number;
  untilMs: number;
  idleMs: number;
  tz: string;
  includeNames: boolean;
  planUsd: number | null;
}

// Any fixed value works: the point is that --demo looks the same on every run.
export const DEFAULT_SEED = 42;

const OPTIONS = {
  days: { type: 'string' },
  month: { type: 'string' },
  year: { type: 'string' },
  all: { type: 'boolean' },
  json: { type: 'boolean' },
  highlights: { type: 'boolean' },
  demo: { type: 'boolean' },
  seed: { type: 'string' },
  'dry-run': { type: 'boolean' },
  'list-files': { type: 'boolean' },
  out: { type: 'string' },
  'include-names': { type: 'boolean' },
  plan: { type: 'string' },
  prices: { type: 'string' },
  idle: { type: 'string' },
  tz: { type: 'string' },
  'claude-dir': { type: 'string' },
  'no-color': { type: 'boolean' },
  open: { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean', short: 'v' },
} as const;

export const HELP_TEXT = `${APP_NAME} ${VERSION} - ${APP_TAGLINE}
Reads the Claude Code transcripts on this machine and prints your month as a receipt.
100% offline: no network, no account, no upload.

Usage: ${NPX_COMMAND} [options]

Period (default: last ${DEFAULT_DAYS} days)
  --days <n>           last n days
  --month <YYYY-MM>    a calendar month in your time zone
  --year <YYYY>        a calendar year: history + /stats cache, hours estimated
  --all                everything still on disk (Claude Code keeps ~30 days by default)

Output
  --out <dir>          folder for the images (default ./${DEFAULT_OUT_DIR}/)
  --json               print the numbers as JSON instead of rendering images
  --highlights         print an excerpt of your prompts (JSON) for the agent writing the story;
                       needs --year or --month
  --open               open receipt.png when done
  --no-color           no colors (NO_COLOR is respected too)

Trust
  --dry-run            list the files that would be read and what is extracted; opens nothing
  --list-files         list the transcript files that would be read, then exit
  --demo               fake data, reads nothing (screenshots, CI); --seed <n> changes it

Numbers
  --include-names      show project and MCP server names (hidden by default)
  --plan <usd>         your monthly plan price; adds "value / plan"
  --prices <file>      JSON price table that extends the built-in one
  --idle <min>         idle gap not counted as active time (default 5)
  --tz <iana>          time zone for hours and days (default: system)
  --claude-dir <path>  Claude Code data folder (default $CLAUDE_CONFIG_DIR or ~/.claude)

  -h, --help           show this help
  -v, --version        print the version`;

// Every user error is one line: bin.ts prints it as-is and exits 1.
const HELP_HINT = 'Run with --help to see the options.';

function tokenize(argv: string[]) {
  try {
    return parseArgs({
      args: argv,
      options: OPTIONS,
      strict: true,
      allowPositionals: false,
      tokens: true,
    });
  } catch (err) {
    const e = err as Error & { code?: string };
    // Node's unknown-option text differs between versions and suggests '--' positionals, which we never accept.
    const message =
      e.code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION'
        ? `Unknown option '${/'([^']*)'/.exec(e.message)?.[1] ?? '?'}'.`
        : e.message.replace(/\s*\n\s*/g, ' ').replace(/([^.?!])$/, '$1.');
    throw userError(`${message} ${HELP_HINT}`);
  }
}

function parseFlags(argv: string[]) {
  const parsed = tokenize(argv);
  // parseArgs silently keeps the last of repeated values and accepts "": both hide typos, so refuse them.
  const seen = new Set<string>();
  for (const t of parsed.tokens) {
    if (t.kind !== 'option' || t.value === undefined) continue;
    if (seen.has(t.name)) throw userError(`--${t.name} was given more than once. ${HELP_HINT}`);
    seen.add(t.name);
    if (t.value.trim() === '') throw userError(`--${t.name} needs a value, got an empty string.`);
  }
  return parsed.values;
}

function positiveNumber(value: string, flag: string): number {
  const n = Number(value);
  // Plain decimals only: Number() would also take "0x10", "1e3" and "Infinity".
  if (!/^\d+(\.\d+)?$/.test(value) || !Number.isFinite(n) || n <= 0)
    throw userError(`--${flag} must be a positive number, got "${value}"`);
  return n;
}

function wholeNumber(value: string, flag: string, min: number, max: number): number {
  const n = Number(value);
  if (!/^\d+$/.test(value) || n < min || n > max)
    throw userError(`--${flag} must be a whole number from ${min} to ${max}, got "${value}"`);
  return n;
}

function idleMs(value: string): number {
  const ms = positiveNumber(value, 'idle') * 60_000;
  if (!Number.isFinite(ms)) throw userError(`--idle is too large, got "${value}"`);
  return ms;
}

export function parseCli(argv: string[], ctx: CliContext): CliConfig {
  const v = parseFlags(argv);
  // "--help"/"--version" anywhere must work even if another flag has a bad value.
  if (v.help || v.version)
    return { ...parseCli([], ctx), mode: v.help ? 'help' : 'version', color: false };

  const periodFlags = [v.days, v.month, v.year].filter((x) => x !== undefined).length;
  if (periodFlags + (v.all === true ? 1 : 0) > 1) {
    throw userError('Use only one of --days, --month, --year, --all.');
  }
  if ([v.json, v.highlights, v['dry-run'], v['list-files']].filter(Boolean).length > 1) {
    throw userError('Use only one of --json, --highlights, --dry-run, --list-files.');
  }
  if (v.demo && (v['dry-run'] || v['list-files'])) {
    throw userError('--demo reads no files, so --dry-run and --list-files do not apply.');
  }
  if (v.highlights && v.demo) throw userError('--demo does not support --highlights.');
  if (v.highlights && v.year === undefined && v.month === undefined)
    throw userError('--highlights needs --year or --month.');
  if (v.year !== undefined) {
    // No yearly images yet: the video is made by the skill from the JSON.
    if (!v.json && !v.highlights && !v['dry-run'] && !v['list-files'])
      throw userError('--year prints JSON only for now: add --json or --highlights.');
  }

  const tz = v.tz ?? ctx.systemTz;
  if (!isValidTimeZone(tz)) {
    throw userError(
      v.tz === undefined
        ? `System time zone "${tz}" is not recognized; pass --tz with an IANA name such as Europe/Rome.`
        : `--tz: unknown time zone "${tz}" (use an IANA name such as Europe/Rome)`,
    );
  }

  let sinceMs: number;
  let untilMs: number;
  let periodKind: CliConfig['periodKind'];
  if (v.month !== undefined) {
    const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(v.month);
    if (!m) throw userError(`--month must look like 2026-09, got "${v.month}"`);
    const year = Number(m[1]);
    // Date.UTC maps years 0-99 to 1900-1999, and no transcript predates the Unix epoch anyway.
    if (year < 1970) throw userError(`--month must be 1970-01 or later, got "${v.month}"`);
    const month = Number(m[2]);
    const next =
      month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, '0')}-01`;
    sinceMs = localMidnight(`${v.month}-01`, tz);
    untilMs = localMidnight(next, tz);
    // The month in progress ends now: its last day is still ahead, so the label would
    // show future days and the current streak could never reach "today".
    if (sinceMs < ctx.nowMs) untilMs = Math.min(untilMs, ctx.nowMs);
    periodKind = 'month';
  } else if (v.year !== undefined) {
    if (!/^\d{4}$/.test(v.year)) throw userError(`--year must look like 2026, got "${v.year}"`);
    const year = Number(v.year);
    if (year < 1970) throw userError(`--year must be 1970 or later, got "${v.year}"`);
    ({ sinceMs, untilMs } = yearRange(year, tz, ctx.nowMs));
    periodKind = 'year';
  } else if (v.all) {
    sinceMs = 0;
    untilMs = ctx.nowMs;
    periodKind = 'all';
  } else {
    const days = v.days === undefined ? DEFAULT_DAYS : wholeNumber(v.days, 'days', 1, MAX_DAYS);
    sinceMs = ctx.nowMs - days * DAY_MS;
    untilMs = ctx.nowMs;
    periodKind = 'days';
  }

  const mode: CliMode = v.help
    ? 'help'
    : v.version
      ? 'version'
      : v.json
        ? 'json'
        : v.highlights
          ? 'highlights'
          : v['dry-run']
            ? 'dryRun'
            : v['list-files']
              ? 'listFiles'
              : 'run';
  return {
    mode,
    demo: v.demo === true,
    seed: v.seed === undefined ? DEFAULT_SEED : wholeNumber(v.seed, 'seed', 0, 2 ** 32 - 1),
    outDir: resolve(v.out ?? DEFAULT_OUT_DIR),
    open: v.open === true,
    // Colors only for humans: a TTY, no NO_COLOR, no --no-color, and never inside --json.
    color: !v['no-color'] && !ctx.env.NO_COLOR && ctx.isTTY && mode === 'run',
    claudeDir: resolve(
      v['claude-dir'] ?? (ctx.env.CLAUDE_CONFIG_DIR || join(ctx.homeDir, '.claude')),
    ),
    pricesFile: v.prices ? resolve(v.prices) : null,
    periodKind,
    sinceMs,
    untilMs,
    idleMs: v.idle === undefined ? DEFAULT_IDLE_MS : idleMs(v.idle),
    tz,
    includeNames: v['include-names'] === true,
    planUsd: v.plan === undefined ? null : positiveNumber(v.plan, 'plan'),
  };
}

// ---------------------------------------------------------------- running the pipeline

/** Everything main() needs from the outside world, so tests can run it in-process. */
export interface Io {
  out(text: string): void; // stdout: data (summary, JSON, file lists)
  err(text: string): void; // stderr: warnings and errors
  progress(done: number, total: number): void;
  ctx: CliContext;
  forceWasm?: boolean; // tests only: exercise the WASM renderer
}

/** `--json | head` closes stdout early: that is not a failure, so exit quietly instead of a stack trace. */
export function onStdoutError(err: NodeJS.ErrnoException, exit: (code: number) => void): void {
  if (err.code === 'EPIPE') exit(0);
  else throw err; // same as having no listener: a real I/O error stays an uncaught exception
}

export function defaultIo(): Io {
  const stderrIsTTY = Boolean(process.stderr.isTTY);
  process.stdout.on('error', (err) => onStdoutError(err, (code) => process.exit(code)));
  return {
    out: (text) => {
      process.stdout.write(`${text}\n`);
    },
    err: (text) => {
      process.stderr.write(`${text}\n`);
    },
    progress: (done, total) => {
      if (!stderrIsTTY) return;
      // \r rewrites the same line; ESC[K clears it when we are done.
      process.stderr.write(done < total ? `\rReading transcripts ${done}/${total}` : '\r\u001b[K');
    },
    ctx: {
      env: process.env,
      nowMs: Date.now(),
      isTTY: Boolean(process.stdout.isTTY),
      homeDir: homedir(),
      systemTz: systemTimeZone(),
    },
  };
}

export async function collectEvents(
  adapter: AgentAdapter,
  files: SourceFile[],
  stats: SourceStats,
  io: Io,
): Promise<Event[]> {
  const events: Event[] = [];
  for (let i = 0; i < files.length; i++) {
    io.progress(i, files.length);
    const before = { ...stats };
    const fileEvents: Event[] = [];
    try {
      for await (const e of adapter.read(files[i], stats)) fileEvents.push(e);
      // Not push(...fileEvents): a spread of ~120k+ items throws RangeError, which would drop the file.
      for (const e of fileEvents) events.push(e);
    } catch (err) {
      // Permission denied, or the file vanished during the scan: skip the whole file
      // (its events and its counters) and go on (spec §12).
      Object.assign(stats, before);
      // Only the error code: the path and the fs message both contain the encoded project
      // folder name, which default output must never show (privacy boundary).
      const code = (err as NodeJS.ErrnoException).code;
      const reason =
        typeof code === 'string' && /^[A-Z0-9_]{1,32}$/.test(code) ? code : 'read error';
      io.err(`warning: skipped 1 unreadable transcript (${reason})`);
    }
  }
  io.progress(files.length, files.length);
  return events;
}

/** A file outside projects/ read by --year; size null when it does not exist. */
export interface ExtraFile {
  path: string;
  size: number | null;
}

const HISTORY_FILE = 'history.jsonl';
const YEAR_FILES = [HISTORY_FILE, 'stats-cache.json'];

/** Files outside projects/ named by name, with stat() only: their content is never opened here. */
async function extraFiles(claudeDir: string, names: string[]): Promise<ExtraFile[]> {
  return Promise.all(
    names.map(async (name) => {
      const path = join(claudeDir, name);
      const st = await stat(path).catch(() => null);
      return { path, size: st ? st.size : null };
    }),
  );
}

const yearFiles = (claudeDir: string) => extraFiles(claudeDir, YEAR_FILES);

/** The files --month may read besides the transcripts (history.jsonl, for the deleted days). */
const monthFiles = (claudeDir: string) => extraFiles(claudeDir, [HISTORY_FILE]);

export function dryRunText(files: SourceFile[], cfg: CliConfig, extra: ExtraFile[] = []): string {
  const totalBytes = files.reduce((s, f) => s + f.size, 0);
  const since = localParts(cfg.sinceMs, cfg.tz).date;
  const mb = (totalBytes / 1_048_576).toFixed(1);
  const transcriptLines = [
    'tool names, file extension and line counts of edits, is_error, isSidechain/isMeta flags,',
    'and the last folder of cwd when it is the project folder (the project name).',
    'Prompt and reply text: read in memory only to measure length and count the fixed',
    'words in src/vocab.ts, then discarded.',
  ];
  const names = cfg.includeNames
    ? 'Project and MCP server names: SHOWN (--include-names).'
    : 'Project and MCP server names: hidden (add --include-names to show them).';
  const listed = [
    'Dry run: no file was opened. These files WOULD be read (size in bytes):',
    ...files.map((f) => `${String(f.size).padStart(12)}  ${f.path}`),
    ...extra.map(
      (f) => `${(f.size === null ? '(not found)' : String(f.size)).padStart(12)}  ${f.path}`,
    ),
  ];
  if (cfg.periodKind === 'year') {
    return [
      ...listed,
      `${files.length} transcript files, ${mb} MB, modified since ${since}; plus history.jsonl and stats-cache.json.`,
      '',
      'Extracted from each transcript line: type, timestamp, sessionId, message id, model, token usage,',
      ...transcriptLines,
      'From history.jsonl: timestamp, project path and sessionId of each prompt. The prompt text',
      'is read only to drop slash commands, then discarded; pasted contents are ignored.',
      'From stats-cache.json: daily message, session and tool-call counts, tokens per model,',
      'per-model totals, the longest session and the date of the first session.',
      'Never read: tool output, Bash commands, thinking, the rest of cwd, git branch, credential and',
      'settings files, anything else outside <claude-dir>/projects.',
      '',
      'In --json: numbers, tool names, model ids and families, file extensions and word counters.',
      names,
      'Output: JSON on stdout; no image is written.',
    ].join('\n');
  }
  const month = cfg.periodKind === 'month';
  return [
    ...listed,
    `${files.length} files, ${mb} MB, modified since ${since}.`,
    '',
    'Extracted from each line: type, timestamp, sessionId, message id, model, token usage,',
    ...transcriptLines,
    ...(month
      ? [
          'history.jsonl is read only if the transcripts of the month start after its first day,',
          'and only for the days before the first transcript. Only the timestamp of each prompt is',
          'extracted; the text is read just to drop slash commands and is not kept; pasted contents',
          'are ignored.',
          'Never read: tool output, Bash commands, thinking, the rest of cwd, git branch, credential and',
          'settings files, anything else outside <claude-dir>/projects.',
        ]
      : [
          // Worded without the file names: the test checks that no file outside projects/ is listed.
          'Never read: tool output, Bash commands, thinking, the rest of cwd, git branch, the prompt',
          'history file, credential and settings files, anything outside <claude-dir>/projects.',
        ]),
    '',
    'On the image, in the terminal and in --json: numbers, tool names, model families,',
    'file extensions and word counters.',
    names,
    `Images would be written to: ${cfg.outDir}`,
  ].join('\n');
}

function periodText(cfg: CliConfig): string {
  return `${localParts(cfg.sinceMs, cfg.tz).date} and ${localParts(cfg.untilMs - 1, cfg.tz).date}`;
}

function noTranscriptsMessage(claudeDir: string): string {
  return [
    `No Claude Code transcripts found in ${join(claudeDir, 'projects')}.`,
    'If your data lives elsewhere, pass --claude-dir <path> or set CLAUDE_CONFIG_DIR.',
    `(${APP_NAME} reads Claude Code only for now.)`,
    'Try --demo to see a sample receipt.',
  ].join('\n');
}

function noActivityMessage(cfg: CliConfig, events: Event[]): string {
  let first = Number.POSITIVE_INFINITY;
  let last = Number.NEGATIVE_INFINITY;
  for (const e of events) {
    first = Math.min(first, e.ts);
    last = Math.max(last, e.ts);
  }
  const range =
    events.length > 0
      ? `Your transcripts cover ${localParts(first, cfg.tz).date} .. ${localParts(last, cfg.tz).date}.`
      : 'The transcript files contain no readable events.';
  return [
    `No activity between ${periodText(cfg)}.`,
    range,
    'Try --all to use everything on disk.',
  ].join('\n');
}

// A date such as "2026-12-01" is 10 chars; 32 leaves room for "2026-12-01 (my rates)".
const MAX_PRICE_DATE_CHARS = 32;

async function loadPrices(path: string | null): Promise<PriceTable> {
  if (!path) return PRICES;
  try {
    const table = loadPriceTable(JSON.parse(await readFile(path, 'utf8')));
    // The date is printed on the receipt and in --json: cap it like the other free-form strings.
    return mergePriceTables(PRICES, { ...table, date: truncate(table.date, MAX_PRICE_DATE_CHARS) });
  } catch (err) {
    throw userError(`--prices ${path}: ${(err as Error).message}`);
  }
}

/**
 * Flags that parse fine but do nothing in this combination. They are not errors (the
 * run is still meaningful), but a silent no-op hides typos, so each gets one stderr note.
 */
export function ignoredFlagNotes(argv: string[], cfg: CliConfig): string[] {
  const given = new Set<string>();
  for (const t of tokenize(argv).tokens) if (t.kind === 'option') given.add(t.name);
  const notes: string[] = [];
  if (cfg.demo && given.has('claude-dir'))
    notes.push('--claude-dir has no effect with --demo (no file is read).');
  if (!cfg.demo && given.has('seed')) notes.push('--seed has no effect without --demo.');
  if (cfg.open) {
    if (cfg.mode === 'json') notes.push('--open has no effect with --json (no image is written).');
    if (cfg.mode === 'dryRun')
      notes.push('--open has no effect with --dry-run (no image is written).');
    if (cfg.mode === 'listFiles')
      notes.push('--open has no effect with --list-files (no image is written).');
    if (cfg.mode === 'highlights')
      notes.push('--open has no effect with --highlights (no image is written).');
  }
  return notes.map((n) => `note: ${n}`);
}

// Project names are folder names (up to 255 bytes) and MCP names come from transcripts: cap
// both in --json so no unbounded string reaches the output. 64 matches the adapter's tool-name cap.
const MAX_JSON_NAME_CHARS = 64;

function withCappedNames(w: Wrapped): Wrapped {
  const cap = (name: string) => truncate(name, MAX_JSON_NAME_CHARS);
  const longest = w.sessions.longest;
  const capped: Wrapped = {
    ...w,
    sessions: { ...w.sessions, longest: longest && { ...longest, project: cap(longest.project) } },
    projects: {
      ...w.projects,
      ...(w.projects.top ? { top: w.projects.top.map((p) => ({ ...p, name: cap(p.name) })) } : {}),
    },
    tools: {
      ...w.tools,
      mcp: { ...w.tools.mcp, ...(w.tools.mcp.names ? { names: w.tools.mcp.names.map(cap) } : {}) },
    },
  };
  return capped;
}

function yearOf(cfg: CliConfig): number {
  return Number(localParts(cfg.sinceMs, cfg.tz).date.slice(0, 4));
}

/**
 * --month only: Claude Code deletes old transcripts, so the first days of the month may have none.
 * Counts the prompts of the whole local days before the first transcript event from history.jsonl
 * (timestamps only) and reports them apart from prompts.count, never added to it.
 */
async function fillDeletedDays(w: Wrapped, cfg: CliConfig): Promise<Wrapped> {
  const first = w.period.firstEventMs;
  if (cfg.periodKind !== 'month' || cfg.demo || first === null) return w;
  const firstDay = localParts(first, cfg.tz).date;
  if (firstDay <= w.period.startDay) return w;
  // history.jsonl may not exist: that is silence, not a warning.
  const [file] = await extraFiles(cfg.claudeDir, [HISTORY_FILE]);
  if (!file || file.size === null) return w;

  const readWarnings: string[] = [];
  const { entries } = await readHistory(
    cfg.claudeDir,
    { sinceMs: cfg.sinceMs, untilMs: localMidnight(firstDay, cfg.tz) },
    { withText: false },
    readWarnings,
  );
  const warnings = [...w.warnings, ...readWarnings];
  if (entries.length === 0) return { ...w, warnings };
  const days = { from: w.period.startDay, to: addDays(firstDay, -1) };
  warnings.push(
    `${days.from} .. ${days.to}: prompts only (transcripts deleted), ${entries.length} prompts counted from ${HISTORY_FILE}.`,
  );
  return {
    ...w,
    prompts: { ...w.prompts, fromHistory: entries.length, fromHistoryDays: days },
    warnings,
  };
}

interface YearSources {
  history: HistoryEntry[];
  cache: StatsCache | null;
  recent: Wrapped | null;
  warnings: string[];
}

/** --demo --year: one seeded event stream gives the history, the cache and the transcripts. Reads nothing. */
function demoSources(cfg: CliConfig, recentSince: number, options: Options): YearSources {
  const { events, history, cache } = demoYearSources(cfg.seed, cfg.sinceMs, cfg.untilMs, cfg.tz);
  const stats: SourceStats = { files: 0, lines: 0, skippedLines: 0, bytes: 0 };
  const recentEvents = events.filter((e) => e.ts >= recentSince);
  const w = aggregate(recentEvents, { ...options, sinceMs: recentSince }, stats);
  return { history, cache, recent: w.sessions.count > 0 ? w : null, warnings: [] };
}

/** The real files; null when --list-files or --dry-run already printed their output. */
async function diskSources(
  cfg: CliConfig,
  recentSince: number,
  options: Options,
  io: Io,
): Promise<YearSources | null> {
  // stat() only, before any read: --dry-run and --list-files must open nothing.
  const files = await claudeCode.discover({ configDir: cfg.claudeDir, sinceMs: recentSince });
  if (cfg.mode === 'listFiles') {
    const extra = (await yearFiles(cfg.claudeDir)).filter((f) => f.size !== null);
    for (const f of files) io.out(`${String(f.size).padStart(12)}  ${f.path}`);
    for (const f of extra) io.out(`${String(f.size).padStart(12)}  ${f.path}`);
    io.err(`${files.length + extra.length} files`);
    return null;
  }
  if (cfg.mode === 'dryRun') {
    io.out(dryRunText(files, cfg, await yearFiles(cfg.claudeDir)));
    return null;
  }

  const warnings: string[] = [];
  const cache = await readStatsCache(cfg.claudeDir, warnings);
  const { entries: history } = await readHistory(
    cfg.claudeDir,
    { sinceMs: 0, untilMs: Number.MAX_SAFE_INTEGER },
    { withText: false },
    warnings,
  );

  // Zero transcripts is fine here: history and the cache still make a year.
  let recent: Wrapped | null = null;
  if (files.length > 0) {
    const stats: SourceStats = { files: 0, lines: 0, skippedLines: 0, bytes: 0 };
    const events = await collectEvents(claudeCode, files, stats, io);
    const w = aggregate(events, { ...options, sinceMs: recentSince }, stats);
    if (w.sessions.count > 0) recent = w;
  }
  return { history, cache, recent, warnings };
}

/**
 * --year: history and the stats cache for the whole year, plus the transcripts of its last
 * DEFAULT_DAYS days for exact hours and cost. Prints JSON only (the video is made from it).
 */
async function runYear(cfg: CliConfig, options: Options, io: Io): Promise<number> {
  const year = yearOf(cfg);
  const recentSince = recentWindowSince(cfg.sinceMs, cfg.untilMs);
  const sources = cfg.demo
    ? demoSources(cfg, recentSince, options)
    : await diskSources(cfg, recentSince, options, io);
  if (sources === null) return 0; // --list-files or --dry-run printed their own output
  const { history, cache, recent, warnings } = sources;

  const yearWarnings: string[] = [];
  const stats = buildYear({
    year,
    tz: cfg.tz,
    idleMs: cfg.idleMs,
    includeNames: cfg.includeNames,
    nowMs: io.ctx.nowMs,
    history,
    cache,
    recent,
    prices: options.prices,
    warnings: yearWarnings,
  });
  if (stats.prompts === 0 && !((stats.messages ?? 0) > 0) && recent === null) {
    const lines = [`No activity in ${year}.`];
    if (history.length > 0) {
      const from = localParts(history[0].ts, cfg.tz).date;
      const to = localParts(history[history.length - 1].ts, cfg.tz).date;
      lines.push(`Your prompt history covers ${from} .. ${to}.`);
    }
    throw userError(lines.join('\n'));
  }

  const allWarnings = [...warnings, ...yearWarnings, ...(recent?.warnings ?? [])];
  for (const warning of allWarnings) io.err(`warning: ${warning}`);
  const endDay = localParts(cfg.untilMs - 1, cfg.tz).date;
  const out = recent
    ? { ...withCappedNames(recent), year: stats, warnings: allWarnings }
    : {
        app: { name: APP_NAME, version: VERSION, demo: cfg.demo },
        period: {
          sinceMs: cfg.sinceMs,
          untilMs: cfg.untilMs,
          label: `${year}-01-01 .. ${endDay}`,
          startDay: `${year}-01-01`,
          endDay,
          firstEventMs: null,
          retentionLimited: false,
        } satisfies Wrapped['period'],
        year: stats,
        warnings: allWarnings,
      };
  io.out(JSON.stringify(out, null, 2));
  return 0;
}

/** --highlights: only history.jsonl is opened; stdout is the JSON excerpt and nothing else. */
async function runHighlights(cfg: CliConfig, io: Io): Promise<number> {
  const warnings: string[] = [];
  const { entries } = await readHistory(
    cfg.claudeDir,
    { sinceMs: cfg.sinceMs, untilMs: cfg.untilMs },
    { withText: true },
    warnings,
  );
  for (const warning of warnings) io.err(`warning: ${warning}`);
  const period = `${localParts(cfg.sinceMs, cfg.tz).date} .. ${localParts(cfg.untilMs - 1, cfg.tz).date}`;
  const h = buildHighlights(entries, { includeNames: cfg.includeNames, tz: cfg.tz, period });
  io.out(JSON.stringify(h, null, 2));
  return 0;
}

async function run(argv: string[], io: Io): Promise<number> {
  const cfg = parseCli(argv, io.ctx);
  if (cfg.mode !== 'help' && cfg.mode !== 'version')
    for (const note of ignoredFlagNotes(argv, cfg)) io.err(note);
  if (cfg.mode === 'help') {
    io.out(HELP_TEXT);
    return 0;
  }
  if (cfg.mode === 'version') {
    io.out(VERSION);
    return 0;
  }

  if (cfg.mode === 'highlights') return runHighlights(cfg, io);

  const options: Options = {
    sinceMs: cfg.sinceMs,
    untilMs: cfg.untilMs,
    idleMs: cfg.idleMs,
    tz: cfg.tz,
    includeNames: cfg.includeNames,
    planUsdPerMonth: cfg.planUsd ?? undefined,
    prices: await loadPrices(cfg.pricesFile),
    demo: cfg.demo,
  };
  if (cfg.periodKind === 'year') return runYear(cfg, options, io);

  const stats: SourceStats = { files: 0, lines: 0, skippedLines: 0, bytes: 0 };
  let events: Event[];
  if (cfg.demo) {
    // --all starts at the epoch: 56 years of fake events take GBs of memory, so demo it as a month.
    const demoSince = cfg.periodKind === 'all' ? cfg.untilMs - DEFAULT_DAYS * DAY_MS : cfg.sinceMs;
    events = demoEvents(cfg.seed, demoSince, cfg.untilMs); // reads no file at all
  } else {
    const files = await claudeCode.discover({ configDir: cfg.claudeDir, sinceMs: cfg.sinceMs });
    const extra = cfg.periodKind === 'month' ? await monthFiles(cfg.claudeDir) : [];
    if (cfg.mode === 'listFiles') {
      const present = extra.filter((f) => f.size !== null);
      for (const f of files) io.out(`${String(f.size).padStart(12)}  ${f.path}`);
      for (const f of present) io.out(`${String(f.size).padStart(12)}  ${f.path}`);
      io.err(`${files.length + present.length} files`);
      return 0;
    }
    if (cfg.mode === 'dryRun') {
      io.out(dryRunText(files, cfg, extra));
      return 0;
    }
    if (files.length === 0) {
      // Plan decision D15: "nothing in this period" and "nothing at all" need different advice.
      const older = await claudeCode.discover({ configDir: cfg.claudeDir, sinceMs: 0 });
      if (older.length > 0) {
        throw userError(
          `No transcripts modified between ${periodText(cfg)}; ${older.length} older transcript files exist. Try --all.`,
        );
      }
      throw userError(noTranscriptsMessage(cfg.claudeDir));
    }
    events = await collectEvents(claudeCode, files, stats, io);
  }

  let w = aggregate(events, options, stats);
  if (w.sessions.count === 0) throw userError(noActivityMessage(cfg, events));
  w = await fillDeletedDays(w, cfg);
  for (const warning of w.warnings) io.err(`warning: ${warning}`);

  if (cfg.mode === 'json') {
    io.out(JSON.stringify(withCappedNames(w), null, 2));
    return 0;
  }

  const { renderAll } = await import('./render/all'); // lazy: satori/resvg load only when rendering
  const rendered = await renderAll(w, { forceWasm: io.forceWasm });
  for (const warning of rendered.warnings) io.err(`warning: ${warning}`);
  const written = await writeOutputs(cfg.outDir, rendered.files);
  io.out(summary(w, written, cfg.color));
  const receipt = written.find((p) => p.endsWith('receipt.png'));
  if (cfg.open && receipt) openFile(receipt);
  return 0;
}

/** Runs the CLI and returns the exit code: 0 ok, 1 user error, 2 internal error (spec §9). */
export async function main(argv: string[], io: Io = defaultIo()): Promise<number> {
  try {
    return await run(argv, io);
  } catch (err) {
    if (isUserError(err)) {
      io.err(`error: ${(err as Error).message}`);
      return 1;
    }
    io.err(`internal error: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`);
    io.err(`Please report it at ${REPO_URL}/issues`);
    return 2;
  }
}
