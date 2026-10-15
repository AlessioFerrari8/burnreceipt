/**
 * What: command-line parsing (pure) and, from Task 16, the main() that runs the pipeline.
 * Why: parseCli() takes argv plus a context object (env, clock, home dir) and
 * returns a plain config, so every flag rule is unit-tested without spawning a process.
 */
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import {
  APP_NAME,
  APP_TAGLINE,
  DAY_MS,
  DEFAULT_DAYS,
  DEFAULT_IDLE_MS,
  DEFAULT_OUT_DIR,
  MAX_DAYS,
  VERSION,
} from './constants';
import { userError } from './errors';
import { isValidTimeZone, localMidnight } from './time';

export interface CliContext {
  env: Record<string, string | undefined>;
  nowMs: number;
  isTTY: boolean;
  homeDir: string;
  systemTz: string;
}
export type CliMode = 'run' | 'json' | 'dryRun' | 'listFiles' | 'help' | 'version';
export interface CliConfig {
  mode: CliMode;
  demo: boolean;
  seed: number;
  outDir: string;
  open: boolean;
  color: boolean;
  claudeDir: string;
  pricesFile: string | null;
  periodKind: 'days' | 'month' | 'all';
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
  all: { type: 'boolean' },
  json: { type: 'boolean' },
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

Usage: npx ${APP_NAME} [options]

Period (default: last ${DEFAULT_DAYS} days)
  --days <n>           last n days
  --month <YYYY-MM>    a calendar month in your time zone
  --all                everything still on disk (Claude Code keeps ~30 days by default)

Output
  --out <dir>          folder for the images (default ./${DEFAULT_OUT_DIR}/)
  --json               print the numbers as JSON instead of rendering images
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

  if ([v.days !== undefined, v.month !== undefined, v.all === true].filter(Boolean).length > 1) {
    throw userError('Use only one of --days, --month, --all.');
  }
  if ([v.json, v['dry-run'], v['list-files']].filter(Boolean).length > 1) {
    throw userError('Use only one of --json, --dry-run, --list-files.');
  }
  if (v.demo && (v['dry-run'] || v['list-files'])) {
    throw userError('--demo reads no files, so --dry-run and --list-files do not apply.');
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
    periodKind = 'month';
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
