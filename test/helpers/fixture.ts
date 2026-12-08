/**
 * What: builds a fake ~/.claude folder whose JSONL lines are shaped like real
 * Claude Code transcripts, plus the totals computed by hand for it.
 * Why: tests must never use real transcripts (private). Every pitfall from
 * docs/research/01-transcript-format.md §3 is reproduced here on purpose.
 */
import { copyFileSync, mkdirSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export type Json = Record<string, unknown>;

export const T0 = Date.parse('2026-10-01T10:00:00.000Z'); // Thursday
export const T2 = Date.parse('2026-10-02T23:30:00.000Z'); // Friday in UTC, 01:30 Saturday in Europe/Rome
export const OLD = Date.parse('2026-08-01T10:00:00.000Z'); // before PERIOD
export const PERIOD = {
  sinceMs: Date.parse('2026-09-11T00:00:00.000Z'),
  untilMs: Date.parse('2026-10-11T00:00:00.000Z'),
};
// Folder names are the encoded cwd (every non-alphanumeric char -> '-'), research 01 §1.
export const PROJECT_MAIN = '-home-user-secret-client-acme';
export const PROJECT_SIDE = '-home-user-side-project';
export const PROJECT_OLD = '-home-user-old-project';
// What a live session file looks like while Claude Code is still writing the last line.
export const TRUNCATED_TAIL = '{"type":"user","timestamp":"2026-10-0';

const iso = (ms: number) => new Date(ms).toISOString();
const sec = (n: number) => n * 1000;
const HOUR_MS = 3_600_000;

function base(session: string, ts: number, sidechain = false): Json {
  return {
    uuid: `u-${ts}`,
    parentUuid: null,
    isSidechain: sidechain,
    timestamp: iso(ts),
    sessionId: session,
    // private fields that must never reach the output, except the last folder of cwd: that is
    // the project name, shown only with --include-names
    cwd: '/home/user/secret-client-acme',
    gitBranch: 'feature/secret',
    version: '2.1.296', // any Claude Code version string; the value is not parsed
    userType: 'external',
  };
}

export function userPrompt(
  session: string,
  ts: number,
  content: string | Json[],
  extra: Json = {},
): Json {
  return { ...base(session, ts), type: 'user', message: { role: 'user', content }, ...extra };
}

export function toolResult(
  session: string,
  ts: number,
  toolUseId: string,
  isError: boolean,
  sidechain = false,
): Json {
  return {
    ...base(session, ts, sidechain),
    type: 'user',
    message: {
      role: 'user',
      content: [
        {
          type: 'tool_result',
          tool_use_id: toolUseId,
          content: isError ? 'Exit code 1\nsecret output' : 'ok',
          is_error: isError,
        },
      ],
    },
    toolUseResult: { stdout: 'secret stdout', stderr: '' },
  };
}

export interface UsageSpec {
  input: number;
  output: number;
  cw5m?: number;
  cw1h?: number;
  cr?: number;
}

/**
 * Claude Code writes one line per content block of a message; early lines carry a
 * partial output_tokens, the last line the final value (research 01 §3.1).
 */
export function assistantLines(o: {
  session: string;
  startTs: number;
  msgId: string;
  model: string;
  usage: UsageSpec;
  blocks: Json[];
  sidechain?: boolean;
}): Json[] {
  const cw5m = o.usage.cw5m ?? 0;
  const cw1h = o.usage.cw1h ?? 0;
  return o.blocks.map((block, i) => ({
    ...base(o.session, o.startTs + sec(i), o.sidechain ?? false),
    type: 'assistant',
    requestId: `req-${o.msgId}`,
    message: {
      id: o.msgId,
      model: o.model,
      role: 'assistant',
      content: [block],
      usage: {
        input_tokens: o.usage.input,
        output_tokens: Math.round((o.usage.output * (i + 1)) / o.blocks.length),
        cache_creation_input_tokens: cw5m + cw1h,
        cache_read_input_tokens: o.usage.cr ?? 0,
        cache_creation: { ephemeral_5m_input_tokens: cw5m, ephemeral_1h_input_tokens: cw1h },
      },
    },
  }));
}

export const text = (t: string): Json => ({ type: 'text', text: t });
export const thinking = (): Json => ({ type: 'thinking', thinking: 'secret reasoning' });
export const toolUse = (id: string, name: string, input: Json): Json => ({
  type: 'tool_use',
  id,
  name,
  input,
});

export function syntheticError(session: string, ts: number, status: number): Json {
  return {
    ...base(session, ts),
    type: 'assistant',
    isApiErrorMessage: true,
    apiErrorStatus: status,
    error: status === 429 ? 'rate_limit' : 'server_error', // HTTP 429 = Too Many Requests
    message: {
      id: `syn-${ts}`,
      model: '<synthetic>',
      role: 'assistant',
      content: [text('API Error')],
      usage: {
        input_tokens: 0,
        output_tokens: 0,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 0,
      },
    },
  };
}

export function systemLine(session: string, ts: number): Json {
  // durationMs is an arbitrary value: no statistic reads system lines.
  return { ...base(session, ts), type: 'system', subtype: 'turn_duration', durationMs: 1234 };
}

/** Objects are JSON-encoded (JSON.stringify keeps U+2028 raw); strings are written as-is. */
export function toJsonl(lines: (Json | string)[], tail = ''): string {
  return `${lines.map((l) => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n')}\n${tail}`;
}

function mainSessionLines(): (Json | string)[] {
  const S = 's1';
  const m1 = assistantLines({
    session: S,
    startTs: T0 + sec(30),
    msgId: 'm1',
    model: 'claude-opus-5-5',
    usage: { input: 100, output: 400, cw5m: 1000, cr: 50_000 },
    blocks: [
      thinking(),
      text("You're absolutely right, let me look."),
      toolUse('tu1', 'Edit', {
        file_path: 'C:\\work\\acme\\src\\app.ts',
        old_string: 'a\nb',
        new_string: 'a\nb\nc\nd',
      }),
      toolUse('tu2', 'Bash', { command: 'cat .env', description: 'secret' }),
    ],
  });
  return [
    userPrompt(S, T0, 'please fix the login bug, thanks'),
    ...m1,
    m1[m1.length - 1], // the same line again, as after a resume
    toolResult(S, T0 + sec(40), 'tu1', false),
    toolResult(S, T0 + sec(41), 'tu2', true),
    userPrompt(S, T0 + sec(60), 'continue'),
    ...assistantLines({
      session: S,
      startTs: T0 + sec(90),
      msgId: 'm2',
      model: 'claude-sonnet-5-5',
      usage: { input: 10, output: 100, cr: 1000 },
      blocks: [
        text('Done.'),
        toolUse('tu3', 'Task', {
          description: 'secret task',
          prompt: 'secret prompt',
          subagent_type: 'general-purpose',
        }),
        toolUse('tu4', 'mcp__github__create_issue', { title: 'secret' }),
        toolUse('tu5', 'Write', {
          file_path: '/home/user/secret-client-acme/README.md',
          content: 'l1\nl2\nl3',
        }),
      ],
    }),
    // 1200 s after T0: well past the 5 min idle threshold, so s1 has two active blocks.
    userPrompt(S, T0 + sec(1200), '[Request interrupted by user]'),
    userPrompt(S, T0 + sec(1210), 'Caveat: harness text', { isMeta: true }),
    userPrompt(S, T0 + sec(1220), '<command-name>/clear</command-name>'),
    userPrompt(S, T0 + sec(1230), 'Agent finished', { origin: { kind: 'task-notification' } }),
    syntheticError(S, T0 + sec(1260), 429),
    systemLine(S, T0 + sec(1265)),
    { ...base(S, T0 + sec(1266)), type: 'assistant' }, // assistant line without message: must not crash
    { type: 'file-history-snapshot', messageId: 'x' }, // no timestamp: ignored
    ...assistantLines({
      session: S,
      startTs: T0 + sec(1320),
      msgId: 'm3',
      model: 'claude-unknown-9',
      usage: { input: 5, output: 50 },
      blocks: [text('line one\u2028line two')],
    }),
    '{not json',
  ];
}

function subagentLines(): Json[] {
  const S = 's1';
  return [
    { ...userPrompt(S, T0 + sec(95), 'secret subagent prompt'), isSidechain: true, agentId: 'a1' },
    ...assistantLines({
      session: S,
      startTs: T0 + sec(100),
      msgId: 'm4',
      model: 'claude-haiku-4-5-20251001',
      usage: { input: 20, output: 300 },
      blocks: [toolUse('tu6', 'Read', { file_path: '/home/user/secret-client-acme/src/db.py' })],
      sidechain: true,
    }),
    toolResult(S, T0 + sec(105), 'tu6', false, true),
  ];
}

/** The lines of a session started in another folder: every line records that cwd. */
const startedIn = (cwd: string, lines: Json[]): Json[] => lines.map((l) => ({ ...l, cwd }));

function sideSessionLines(): Json[] {
  const S = 's2';
  return startedIn('/home/user/side-project', [
    userPrompt(S, T2, 'yes'),
    ...assistantLines({
      session: S,
      startTs: T2 + sec(30),
      msgId: 'm5',
      model: 'claude-opus-5-5',
      usage: { input: 10, output: 1000 },
      blocks: [text('Sure.')],
    }),
    userPrompt(S, T2 + sec(120), [{ type: 'text', text: 'thank you' }]),
  ]);
}

function oldSessionLines(): Json[] {
  return startedIn('/home/user/old-project', [
    userPrompt('s3', OLD, 'continue'),
    ...assistantLines({
      session: 's3',
      startTs: OLD + sec(10),
      msgId: 'm6',
      model: 'claude-opus-5-5',
      usage: { input: 1, output: 999 },
      blocks: [text('ok')],
    }),
  ]);
}

export interface FixtureFiles {
  root: string;
  projectsDir: string;
  mainFile: string;
  subagentFile: string;
  sideFile: string;
  oldFile: string;
  emptyFile: string;
}

function write(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

export function writeFixtureTree(root: string): FixtureFiles {
  const projectsDir = join(root, 'projects');
  const files: FixtureFiles = {
    root,
    projectsDir,
    mainFile: join(projectsDir, PROJECT_MAIN, 's1.jsonl'),
    subagentFile: join(projectsDir, PROJECT_MAIN, 's1', 'subagents', 'agent-a1.jsonl'),
    sideFile: join(projectsDir, PROJECT_SIDE, 's2.jsonl'),
    oldFile: join(projectsDir, PROJECT_OLD, 's3.jsonl'),
    emptyFile: join(projectsDir, PROJECT_SIDE, 'empty.jsonl'),
  };
  write(files.mainFile, toJsonl(mainSessionLines(), TRUNCATED_TAIL));
  write(files.subagentFile, toJsonl(subagentLines()));
  write(files.sideFile, toJsonl(sideSessionLines()));
  write(files.oldFile, toJsonl(oldSessionLines()));
  write(files.emptyFile, '');
  // Files the tool must never open (spec §10 allowlist): outside projects/ or not .jsonl.
  write(
    join(root, 'history.jsonl'),
    `${JSON.stringify({ display: 'secret typed prompt', timestamp: T0 })}\n`,
  );
  write(join(root, '.credentials.json'), '{"token":"secret"}');
  write(join(projectsDir, PROJECT_MAIN, 'memory', 'MEMORY.md'), '# secret notes\n');
  write(join(projectsDir, PROJECT_MAIN, 'tool-results', 'x.txt'), 'secret spill-over\n');
  // Fixed mtimes so discover()'s "skip files older than the period" is deterministic.
  // One hour after the last event (T2), inside PERIOD; utimes takes seconds.
  const recent = (T2 + HOUR_MS) / 1000;
  for (const f of [files.mainFile, files.subagentFile, files.sideFile, files.emptyFile])
    utimesSync(f, recent, recent);
  utimesSync(files.oldFile, OLD / 1000, OLD / 1000);
  return files;
}

/**
 * Totals for the files inside PERIOD, computed by hand from the lines above.
 * Usage after dedup: m1 opus-5-5 (in 100, out 400, cw5m 1000, cr 50000), m2 sonnet-5-5 (10, 100, cr 1000),
 * m3 unknown (5, 50), m4 haiku-4-5 sidechain (20, 300), m5 opus-5-5 (10, 1000).
 * Cost: m1 0.0234 + m2 0.00112 + m4 0.00152 + m5 0.02004 = 0.04608 USD; m3 is unpriced (5 + 50 tokens).
 * Active time (5 min idle): s1 = 0..105 s + 1200..1320 s = 225 s; s2 = 0..120 s; total 345 s.
 */
export const FIXTURE_EXPECTED = {
  tokens: { input: 145, output: 1850, cacheWrite: 1000, cacheRead: 51_000 },
  naiveOutputSum: 3000, // what summing every streaming line would give (m1 100+200+300+400+400, m2 25+50+75+100, ...)
  costUsd: 0.04608,
  unpricedTokens: 55,
  prompts: 4,
  typedChars: 52, // 'please fix the login bug, thanks' 32 + 'continue' 8 + 'yes' 3 + 'thank you' 9
  medianChars: 8.5,
  sessions: 2,
  projects: 2,
  toolCalls: 6, // Edit, Bash, Agent (Task), mcp, Write, Read (subagent)
  toolResults: 3,
  toolErrors: 1,
  linesAdded: 7, // Edit 4 + Write 3
  linesRemoved: 2,
  editedFiles: 2,
  skippedLines: 2, // '{not json' + the truncated tail
  activeMs: 345_000,
  sessionActiveMs: { s1: 225_000, s2: 120_000 },
  sidechainOutput: 300,
  counters: {
    continue: 1,
    yes: 1,
    please: 1,
    thanks: 2,
    interrupt: 1,
    absolutelyRight: 1,
  },
} as const;

/** First local day (UTC) of the prompts written by writeYearSources inside 2026. */
export const YEAR_HISTORY_FROM = '2026-03-02';

/**
 * Adds the yearly sources to a fixture root: a history.jsonl with prompts across 2026 (plus one
 * in 2025 and a slash command, both left out of 2026) and, unless told not to, a copy of
 * fixtures/stats-cache.v5.json. Overwrites the minimal history.jsonl of writeFixtureTree.
 */
export function writeYearSources(root: string, opts: { cache?: boolean } = {}): void {
  const project = '/home/user/secret-client-acme';
  const row = (iso: string, display = 'secret typed prompt', sessionId = 'h1') =>
    JSON.stringify({ display, pastedContents: {}, timestamp: Date.parse(iso), project, sessionId });
  const lines = [
    row('2025-12-30T10:00:00.000Z', 'last year', 'h0'),
    row('2026-03-02T09:00:00.000Z'),
    row('2026-03-02T09:03:00.000Z'),
    row('2026-03-03T09:00:00.000Z'),
    row('2026-03-03T09:01:00.000Z', '/model opus'),
    row('2026-08-11T17:05:00.000Z', 'secret typed prompt', 'h2'),
    row('2026-10-01T10:00:00.000Z', 'secret typed prompt', 'h3'),
    row('2026-10-02T23:30:00.000Z', 'secret typed prompt', 'h3'),
  ];
  write(join(root, 'history.jsonl'), `${lines.join('\n')}\n`);
  if (opts.cache !== false) {
    copyFileSync(
      join(__dirname, '..', 'fixtures', 'stats-cache.v5.json'),
      join(root, 'stats-cache.json'),
    );
  }
}
