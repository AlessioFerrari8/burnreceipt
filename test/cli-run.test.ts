import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { claudeCode } from '../src/adapters/claude-code';
import { type CliContext, collectEvents, type Io, main, onStdoutError } from '../src/cli';
import { VERSION } from '../src/constants';
import type { AgentAdapter, SourceFile, SourceStats } from '../src/types';
import {
  assistantLines,
  PROJECT_MAIN,
  text,
  toJsonl,
  userPrompt,
  writeFixtureTree,
  writeYearSources,
  YEAR_HISTORY_FROM,
} from './helpers/fixture';
import { tmpDir } from './helpers/pipeline';
import { pngInfo } from './helpers/png';

const NOW = Date.parse('2026-10-11T12:00:00Z');
// Inside the default 30 days before NOW.
const T_PROMPT = Date.parse('2026-10-05T10:00:00Z');

function fakeIo(ctx: Partial<CliContext> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const io: Io = {
    out: (s) => out.push(s),
    err: (s) => err.push(s),
    progress: () => undefined,
    ctx: {
      env: {},
      nowMs: NOW,
      isTTY: false,
      homeDir: tmpDir('br-home-'),
      systemTz: 'UTC',
      ...ctx,
    },
  };
  return { io, stdout: () => out.join('\n'), stderr: () => err.join('\n') };
}

function fixtureRoot(): string {
  const root = tmpDir('br-claude-');
  writeFixtureTree(root);
  return root;
}

const OUTPUT_FILES = [
  'activity.png',
  'activity.svg',
  'receipt-compact.png',
  'receipt-compact.svg',
  'receipt.png',
  'receipt.svg',
  'report.html',
];

function expectImages(outDir: string): void {
  expect(readdirSync(outDir).sort()).toEqual(OUTPUT_FILES);
  expect(pngInfo(readFileSync(join(outDir, 'receipt.png')))).toMatchObject({
    isPng: true,
    width: 1080,
    height: 1920,
  });
  expect(pngInfo(readFileSync(join(outDir, 'receipt-compact.png')))).toMatchObject({
    isPng: true,
    width: 1080,
    height: 1350,
  });
  expect(pngInfo(readFileSync(join(outDir, 'activity.png')))).toMatchObject({
    isPng: true,
    width: 1080,
    height: 1350,
  });
}

describe('main', () => {
  it('--demo writes the three PNGs, the SVGs and report.html', async () => {
    const outDir = join(tmpDir(), 'out');
    const t = fakeIo();
    expect(await main(['--demo', '--out', outDir], t.io)).toBe(0);
    expectImages(outDir);
    expect(t.stdout()).toContain('DEMO DATA');
    expect(t.stdout()).toContain(join(outDir, 'receipt.png'));
  });

  it('renders the fixture month end to end', async () => {
    const outDir = join(tmpDir(), 'out');
    const root = fixtureRoot();
    const t = fakeIo();
    expect(await main(['--claude-dir', root, '--out', outDir], t.io)).toBe(0);
    expectImages(outDir);
    expect(t.stderr()).toMatch(/not priced/); // claude-unknown-9
    // Privacy by default (failure mode 13): no written file holds names, prompt text or paths.
    // 'github' is not checked: report.html links REPO_URL; the fixture's MCP name is covered by --json.
    const json = fakeIo();
    await main(['--json', '--claude-dir', root], json.io);
    const outputs = [
      ...['report.html', 'receipt.svg', 'receipt-compact.svg', 'activity.svg'].map((f) =>
        readFileSync(join(outDir, f), 'utf8'),
      ),
      json.stdout(),
      t.stderr(),
    ];
    const privates = [
      PROJECT_MAIN,
      'secret',
      'acme',
      'side-project',
      'login',
      'feature/',
      '/home/user',
      root,
      outDir,
    ];
    for (const out of outputs) for (const s of privates) expect(out).not.toContain(s);
  });

  it('renders with the WASM fallback too', async () => {
    const outDir = join(tmpDir(), 'out');
    const t = fakeIo();
    t.io.forceWasm = true;
    expect(await main(['--demo', '--out', outDir], t.io)).toBe(0);
    expectImages(outDir);
  });

  it('--json on the fixture prints the Wrapped totals', async () => {
    const t = fakeIo();
    expect(await main(['--json', '--claude-dir', fixtureRoot()], t.io)).toBe(0);
    const w = JSON.parse(t.stdout());
    expect(w.tokens.output).toBe(1850);
    expect(w.sessions.count).toBe(2);
  });

  it('--json output contains no private strings', async () => {
    const t = fakeIo();
    await main(['--json', '--claude-dir', fixtureRoot()], t.io);
    for (const s of ['secret', 'acme', 'login', 'side-project', 'github', '/home/user', 'feature/'])
      expect(t.stdout()).not.toContain(s);
  });

  it('--include-names reveals project names: the folder name, never the encoded path', async () => {
    const t = fakeIo();
    await main(['--json', '--include-names', '--claude-dir', fixtureRoot()], t.io);
    const w = JSON.parse(t.stdout());
    expect(w.projects.top.map((p: { name: string }) => p.name)).toEqual([
      'secret-client-acme',
      'side-project',
    ]);
    expect(w.sessions.longest.project).toBe('secret-client-acme');
    for (const s of [PROJECT_MAIN, 'home-user', '/home/']) expect(t.stdout()).not.toContain(s);
  });

  it('exits 1 with a clear message when there are no transcripts', async () => {
    const empty = tmpDir('br-empty-');
    const t = fakeIo();
    expect(await main(['--claude-dir', empty], t.io)).toBe(1);
    for (const s of [
      join(empty, 'projects'),
      '--claude-dir',
      'CLAUDE_CONFIG_DIR',
      'Claude Code only',
      '--demo',
    ])
      expect(t.stderr()).toContain(s);
  });

  it('suggests --all when transcripts exist only outside the period', async () => {
    const t = fakeIo({ nowMs: Date.parse('2027-03-01T00:00:00Z') });
    expect(await main(['--claude-dir', fixtureRoot()], t.io)).toBe(1);
    expect(t.stderr()).toMatch(/older transcript files exist/);
    expect(t.stderr()).toContain('--all');
  });

  it('exits 1 when files exist but no event is in the period', async () => {
    const t = fakeIo();
    expect(await main(['--claude-dir', fixtureRoot(), '--month', '2026-07'], t.io)).toBe(1);
    expect(t.stderr()).toContain('No activity between 2026-07-01 and 2026-07-31');
    expect(t.stderr()).toContain('2026-08-01 .. 2026-10-02');
    expect(t.stderr()).toContain('--all');
  });

  it('--dry-run lists the files and creates nothing', async () => {
    const outDir = join(tmpDir(), 'out');
    const t = fakeIo();
    expect(await main(['--dry-run', '--claude-dir', fixtureRoot(), '--out', outDir], t.io)).toBe(0);
    expect(t.stdout()).toContain('s1.jsonl');
    expect(t.stdout()).toContain('agent-a1.jsonl');
    expect(t.stdout()).not.toMatch(/history\.jsonl|credentials|MEMORY/);
    expect(t.stdout()).toContain('hidden');
    expect(existsSync(outDir)).toBe(false);
  });

  it('--list-files prints sizes and paths', async () => {
    const t = fakeIo();
    expect(await main(['--list-files', '--claude-dir', fixtureRoot()], t.io)).toBe(0);
    expect(t.stdout().split('\n')).toHaveLength(4);
  });

  it('--prices can price an unknown model', async () => {
    const file = join(tmpDir(), 'prices.json');
    writeFileSync(
      file,
      JSON.stringify({
        date: '2026-12-01',
        rules: [{ id: 'claude-unknown-9', price: { in: 1, out: 1, cw5m: 1, cw1h: 1, cr: 1 } }],
      }),
    );
    const t = fakeIo();
    expect(await main(['--json', '--claude-dir', fixtureRoot(), '--prices', file], t.io)).toBe(0);
    const w = JSON.parse(t.stdout());
    expect(w.cost.unpricedTokens).toBe(0);
    expect(w.cost.priceTableDate).toBe('2026-12-01');
  });

  it('a malformed --prices file is a user error', async () => {
    const file = join(tmpDir(), 'prices.json');
    writeFileSync(file, '{');
    const t = fakeIo();
    expect(await main(['--json', '--demo', '--prices', file], t.io)).toBe(1);
    expect(t.stderr()).toContain('--prices');
  });

  it('exits 1 when --out cannot be written', async () => {
    const file = join(tmpDir(), 'not-a-dir');
    writeFileSync(file, 'x');
    const t = fakeIo();
    expect(await main(['--demo', '--out', join(file, 'out')], t.io)).toBe(1);
    expect(t.stderr()).toContain('Cannot write');
  });

  it('rejects bad flags with exit 1', async () => {
    const t = fakeIo();
    expect(await main(['--days', 'x'], t.io)).toBe(1);
    expect(t.stderr()).toMatch(/^error: /);
  });

  it('--help and --version', async () => {
    const help = fakeIo();
    expect(await main(['--help'], help.io)).toBe(0);
    expect(help.stdout()).toContain('--dry-run');
    const version = fakeIo();
    expect(await main(['--version'], version.io)).toBe(0);
    expect(version.stdout()).toBe(VERSION);
  });
});

describe('collectEvents', () => {
  it('skips a file that vanished after discovery with a one-line warning', async () => {
    const root = fixtureRoot();
    const files = await claudeCode.discover({ configDir: root, sinceMs: 0 });
    const gone = { ...files[0], path: join(root, 'projects', 'gone', 'missing.jsonl') };
    const t = fakeIo();
    const okStats: SourceStats = { files: 0, lines: 0, skippedLines: 0, bytes: 0 };
    const expected = await collectEvents(claudeCode, files, okStats, t.io);
    const stats: SourceStats = { files: 0, lines: 0, skippedLines: 0, bytes: 0 };
    const events = await collectEvents(claudeCode, [gone, ...files], stats, t.io);
    expect(events).toEqual(expected);
    expect(stats).toEqual(okStats); // the skipped file is not counted
    // No path and no fs error text: both contain the encoded project folder name.
    expect(t.stderr()).toBe('warning: skipped 1 unreadable transcript (ENOENT)');
    expect(t.stderr()).not.toContain('missing.jsonl');
    expect(t.stderr()).not.toContain(root);
  });
});

describe('collectEvents: large files', () => {
  it('keeps a file with more events than a spread call can take', async () => {
    const count = 200_000;
    const adapter: AgentAdapter = {
      id: 'fake',
      displayName: 'Fake',
      discover: async () => [],
      read: async function* () {
        for (let i = 0; i < count; i++) yield { kind: 'tick', ts: i, session: 's' };
      },
    };
    const file: SourceFile = {
      path: 'a.jsonl',
      size: 0,
      mtimeMs: 0,
      projectKey: 'p',
      isSubagent: false,
    };
    const t = fakeIo();
    const stats: SourceStats = { files: 0, lines: 0, skippedLines: 0, bytes: 0 };
    const events = await collectEvents(adapter, [file], stats, t.io);
    expect(events).toHaveLength(count);
    expect(t.stderr()).toBe('');
  });
});

describe('main: --demo --all', () => {
  it('stays a month of fake data instead of starting in 1970', async () => {
    const t = fakeIo();
    expect(await main(['--json', '--demo', '--all'], t.io)).toBe(0);
    const w = JSON.parse(t.stdout());
    expect(w.period.firstEventMs).toBeGreaterThanOrEqual(NOW - 30 * 86_400_000);
  });
});

describe('main: --demo --year', () => {
  it('--demo --year 2026 --json prints a yearly aggregate from fake data', async () => {
    const t = fakeIo();
    expect(await main(['--demo', '--year', '2026', '--json'], t.io)).toBe(0);
    const out = JSON.parse(t.stdout());
    expect(out.app.demo).toBe(true);
    expect(out.year.year).toBe(2026);
    expect(out.year.coverage.statsCache).not.toBeNull();
    expect(out.year.coverage.statsCache.to).toBe('2026-10-11');
    expect(typeof out.year.cost.exactYearUsd).toBe('number');
    expect(out.year.cost.recentUsd).toBe(out.cost.totalUsd);
    expect(out.year.prompts).toBeGreaterThan(1000);
    expect(out.warnings.some((w: string) => w.startsWith('stats-cache.json stops'))).toBe(false);
  });

  it('is identical for the same --seed and differs between seeds', async () => {
    const run = async (seed: string) => {
      const t = fakeIo();
      expect(await main(['--demo', '--year', '2026', '--json', '--seed', seed], t.io)).toBe(0);
      return t.stdout();
    };
    const a = await run('7');
    expect(await run('7')).toBe(a);
    expect(await run('8')).not.toBe(a);
  });

  it('reads no file: --claude-dir changes nothing but a note', async () => {
    const full = fixtureRoot();
    writeYearSources(full);
    const a = fakeIo();
    expect(await main(['--demo', '--year', '2026', '--json', '--claude-dir', full], a.io)).toBe(0);
    const b = fakeIo();
    const empty = tmpDir('br-empty-');
    expect(await main(['--demo', '--year', '2026', '--json', '--claude-dir', empty], b.io)).toBe(0);
    expect(a.stdout()).toBe(b.stdout());
    expect(a.stderr()).toMatch(/note: --claude-dir has no effect with --demo/);
  });
});

describe('main: hardening', () => {
  it('caps long project names in --json --include-names', async () => {
    const root = tmpDir('br-claude-');
    const long = `p${'x'.repeat(200)}`;
    const dir = join(root, 'projects', `-home-user-${long}`);
    mkdirSync(dir, { recursive: true });
    const lines = [
      userPrompt('s1', T_PROMPT, 'hello'),
      userPrompt('s1', T_PROMPT + 60_000, 'again'),
    ];
    writeFileSync(
      join(dir, 's1.jsonl'),
      toJsonl(lines.map((l) => ({ ...l, cwd: `/home/user/${long}` }))),
    );
    const t = fakeIo();
    expect(await main(['--json', '--include-names', '--claude-dir', root], t.io)).toBe(0);
    const name: string = JSON.parse(t.stdout()).projects.top[0].name;
    expect(name.startsWith('pxxxx')).toBe(true);
    expect(Array.from(name)).toHaveLength(64);
    expect(t.stdout()).not.toContain('x'.repeat(100));
    expect(t.stdout()).not.toContain('fileKey');
  });

  it('notes flags that have no effect instead of ignoring them silently', async () => {
    const a = fakeIo();
    expect(await main(['--json', '--demo', '--claude-dir', tmpDir()], a.io)).toBe(0);
    expect(a.stderr()).toMatch(/note: --claude-dir has no effect with --demo/);
    const b = fakeIo();
    expect(await main(['--json', '--seed', '7', '--claude-dir', fixtureRoot()], b.io)).toBe(0);
    expect(b.stderr()).toMatch(/note: --seed has no effect without --demo/);
    const c = fakeIo();
    expect(await main(['--json', '--open', '--demo'], c.io)).toBe(0);
    expect(c.stderr()).toMatch(/note: --open has no effect with --json/);
    const d = fakeIo();
    expect(await main(['--json', '--demo'], d.io)).toBe(0);
    expect(d.stderr()).not.toMatch(/note:/);
  });
});

describe('main: fix round 1', () => {
  it('caps a long priceTableDate from --prices', async () => {
    const file = join(tmpDir(), 'prices.json');
    writeFileSync(file, JSON.stringify({ date: `2026-12-01${'z'.repeat(500)}`, rules: [] }));
    const t = fakeIo();
    expect(await main(['--json', '--demo', '--prices', file], t.io)).toBe(0);
    expect(JSON.parse(t.stdout()).cost.priceTableDate.length).toBeLessThanOrEqual(32);
  });

  it('a closed stdout (EPIPE) exits quietly with 0, other stdout errors still throw', () => {
    const codes: number[] = [];
    const epipe = Object.assign(new Error('write EPIPE'), { code: 'EPIPE' });
    onStdoutError(epipe, (code) => codes.push(code));
    expect(codes).toEqual([0]);
    const other = Object.assign(new Error('boom'), { code: 'EIO' });
    expect(() => onStdoutError(other, (code) => codes.push(code))).toThrow('boom');
    expect(codes).toEqual([0]);
  });
});

describe('main: --year', () => {
  function yearRoot(opts: { transcripts?: boolean; cache?: boolean } = {}): string {
    const root = opts.transcripts === false ? tmpDir('br-claude-') : fixtureRoot();
    writeYearSources(root, { cache: opts.cache });
    return root;
  }

  it('--year 2026 --json prints the recent Wrapped plus the yearly aggregate', async () => {
    const t = fakeIo();
    expect(await main(['--year', '2026', '--json', '--claude-dir', yearRoot()], t.io)).toBe(0);
    const out = JSON.parse(t.stdout());
    expect(out.sessions.count).toBe(2);
    expect(out.year.year).toBe(2026);
    expect(out.year.activeHours.estimated).toBe(true);
    expect(out.year.coverage.history).toEqual({ from: YEAR_HISTORY_FROM, to: '2026-10-02' });
    expect(out.year.coverage.statsCache).toEqual({ from: '2026-08-11', to: '2026-09-30' });
    expect(out.year.prompts).toBe(6);
    expect(out.year.messages).toBe(215);
    expect(out.year.longestSession).toEqual({
      durationMs: 146_000_000,
      messages: 90,
      date: '2026-08-11',
    });
    expect(out.year.cost.recentUsd).toBe(out.cost.totalUsd);
    expect(out.warnings.some((w: string) => w.startsWith('Prompt history starts on'))).toBe(true);
    for (const w of out.warnings) expect(t.stderr()).toContain(`warning: ${w}`);
    expect(t.stdout()).not.toMatch(/secret|acme/);
  });

  it('prints the minimal JSON when there are no transcripts', async () => {
    const t = fakeIo();
    const root = yearRoot({ transcripts: false });
    expect(await main(['--year', '2026', '--json', '--claude-dir', root], t.io)).toBe(0);
    const out = JSON.parse(t.stdout());
    expect(Object.keys(out)).toEqual(['app', 'period', 'year', 'warnings']);
    expect(out.period).toMatchObject({
      label: '2026-01-01 .. 2026-10-11',
      startDay: '2026-01-01',
      endDay: '2026-10-11',
      firstEventMs: null,
      retentionLimited: false,
    });
    expect(out.year.coverage.transcripts).toBeNull();
    expect(out.year.cost.recentUsd).toBeNull();
  });

  it('without stats-cache.json the cache figures are null and the warning is shown', async () => {
    const t = fakeIo();
    const root = yearRoot({ cache: false });
    expect(await main(['--year', '2026', '--json', '--claude-dir', root], t.io)).toBe(0);
    const out = JSON.parse(t.stdout());
    expect(out.year.messages).toBeNull();
    expect(out.year.sessions).toBeNull();
    expect(out.year.toolCalls).toBeNull();
    const warning = out.warnings.find((w: string) => w.startsWith('stats-cache.json not found'));
    expect(warning).toBeDefined();
    expect(t.stderr()).toContain(`warning: ${warning}`);
  });

  it('exits 1 for a year without activity and says what the history covers', async () => {
    const t = fakeIo();
    expect(await main(['--year', '2019', '--json', '--claude-dir', yearRoot()], t.io)).toBe(1);
    expect(t.stderr()).toContain('No activity in 2019.');
    expect(t.stderr()).toContain('Your prompt history covers 2025-12-30 .. 2026-10-02.');
  });

  it('--dry-run --year lists history.jsonl and stats-cache.json without opening them', async () => {
    const root = yearRoot();
    // A FIFO blocks any read until a writer shows up: if the dry run opened it, the test would hang.
    const fifo = process.platform !== 'win32';
    if (fifo) {
      rmSync(join(root, 'stats-cache.json'));
      execFileSync('mkfifo', [join(root, 'stats-cache.json')]);
    }
    const t = fakeIo();
    expect(await main(['--dry-run', '--year', '2026', '--claude-dir', root], t.io)).toBe(0);
    const out = t.stdout();
    expect(out).toContain('s1.jsonl');
    expect(out).toContain(join(root, 'history.jsonl'));
    expect(out).toContain(join(root, 'stats-cache.json'));
    expect(out).not.toMatch(/Never read:.*history/s);
    expect(out).toContain('JSON');
  });

  it('--dry-run --year marks missing yearly files', async () => {
    const t = fakeIo();
    expect(await main(['--dry-run', '--year', '2026', '--claude-dir', fixtureRoot()], t.io)).toBe(
      0,
    );
    expect(t.stdout()).toMatch(/\(not found\)\s+\S*stats-cache\.json/);
  });

  it('--list-files --year adds the two yearly files', async () => {
    const t = fakeIo();
    expect(await main(['--list-files', '--year', '2026', '--claude-dir', yearRoot()], t.io)).toBe(
      0,
    );
    const lines = t.stdout().split('\n');
    expect(lines).toHaveLength(6);
    expect(lines.some((l) => l.endsWith('history.jsonl'))).toBe(true);
    expect(lines.some((l) => l.endsWith('stats-cache.json'))).toBe(true);
  });
});

describe('main: --month with deleted days', () => {
  const SEP15 = Date.parse('2026-09-15T10:00:00.000Z');
  const PROMPTS_ONLY = '2026-09-01 .. 2026-09-14: prompts only (transcripts deleted), ';

  /** One transcript session on 2026-09-15 only, and a history.jsonl reaching back to 31 Aug. */
  function septemberRoot(
    history: string[] | null = [
      '2026-08-31T10:00:00.000Z',
      '2026-09-01T10:00:00.000Z',
      '2026-09-02T10:00:00.000Z|/model x',
      '2026-09-03T10:00:00.000Z',
      '2026-09-14T23:30:00.000Z',
      '2026-09-15T09:00:00.000Z',
    ],
  ): string {
    const root = tmpDir('br-claude-');
    const file = join(root, 'projects', PROJECT_MAIN, 'sep.jsonl');
    mkdirSync(join(root, 'projects', PROJECT_MAIN), { recursive: true });
    const lines = [
      userPrompt('sep', SEP15, 'hello there'),
      ...assistantLines({
        session: 'sep',
        startTs: SEP15 + 1000,
        msgId: 'msg-sep',
        model: 'claude-opus-5-5',
        usage: { input: 10, output: 20 },
        blocks: [text('ok')],
      }),
    ];
    writeFileSync(file, toJsonl(lines));
    const mtime = (SEP15 + 3_600_000) / 1000;
    utimesSync(file, mtime, mtime);
    if (history) {
      const rows = history.map((h) => {
        const [iso, display = 'secret typed prompt'] = h.split('|');
        return JSON.stringify({
          display,
          pastedContents: {},
          timestamp: Date.parse(iso),
          project: '/home/user/secret-client-acme',
          sessionId: 'h1',
        });
      });
      writeFileSync(join(root, 'history.jsonl'), `${rows.join('\n')}\n`);
    }
    return root;
  }

  async function json(args: string[], root: string) {
    const t = fakeIo();
    const code = await main([...args, '--json', '--claude-dir', root], t.io);
    return { code, t, out: code === 0 ? JSON.parse(t.stdout()) : null };
  }

  it('counts the prompts of the days before the first transcript, from history.jsonl', async () => {
    const { code, t, out } = await json(['--month', '2026-09'], septemberRoot());
    expect(code).toBe(0);
    expect(out.prompts.fromHistory).toBe(3);
    expect(out.prompts.fromHistoryDays).toEqual({ from: '2026-09-01', to: '2026-09-14' });
    expect(out.prompts.count).toBe(1); // transcripts only
    expect(out.period.retentionLimited).toBe(false);
    expect(out.warnings).toContain(`${PROMPTS_ONLY}3 prompts counted from history.jsonl.`);
    expect(t.stderr()).toContain('prompts only (transcripts deleted)');
  });

  it('cuts the gap at the local midnight of the first transcript day', async () => {
    const { out } = await json(['--month', '2026-09', '--tz', 'Europe/Rome'], septemberRoot());
    // 23:30Z on the 14th is already the 15th in Rome: that day belongs to the transcripts.
    expect(out.prompts.fromHistory).toBe(2);
    expect(out.prompts.fromHistoryDays).toEqual({ from: '2026-09-01', to: '2026-09-14' });
  });

  it('without history.jsonl: no field, no warning, no error', async () => {
    const { code, t, out } = await json(['--month', '2026-09'], septemberRoot(null));
    expect(code).toBe(0);
    expect(out.prompts).not.toHaveProperty('fromHistory');
    expect(out.prompts).not.toHaveProperty('fromHistoryDays');
    expect(JSON.stringify(out.warnings) + t.stderr()).not.toContain('history.jsonl');
  });

  it('with no prompt in the gap: no field and no warning', async () => {
    const root = septemberRoot(['2026-08-31T10:00:00.000Z', '2026-09-15T09:00:00.000Z']);
    const { out } = await json(['--month', '2026-09'], root);
    expect(out.prompts).not.toHaveProperty('fromHistory');
    expect(out.prompts).not.toHaveProperty('fromHistoryDays');
    expect(out.warnings.some((w: string) => w.includes('prompts only'))).toBe(false);
  });

  it('never opens history.jsonl for the default run or a month without a gap', async () => {
    // The fixture history.jsonl is malformed for readHistory: opening it would add a field or a warning.
    for (const args of [[], ['--month', '2026-10']]) {
      const { code, t, out } = await json(args, fixtureRoot());
      expect(code).toBe(0);
      expect(out.prompts).not.toHaveProperty('fromHistory');
      expect(JSON.stringify(out.warnings) + t.stderr()).not.toMatch(/history/);
    }
  });

  it('--dry-run --month lists history.jsonl and not stats-cache.json', async () => {
    const root = fixtureRoot();
    const t = fakeIo();
    expect(await main(['--dry-run', '--month', '2026-09', '--claude-dir', root], t.io)).toBe(0);
    const out = t.stdout();
    expect(out).toContain(join(root, 'history.jsonl'));
    expect(out).not.toContain('stats-cache.json');
    expect(out).toContain('only for the days before the first transcript');
    expect(out).toMatch(/Never read:/);
    expect(out).not.toMatch(/Never read:.*history/s);
  });

  it('--list-files lists history.jsonl for --month only', async () => {
    const root = fixtureRoot();
    const month = fakeIo();
    expect(await main(['--list-files', '--month', '2026-10', '--claude-dir', root], month.io)).toBe(
      0,
    );
    expect(month.stdout()).toContain(join(root, 'history.jsonl'));
    const def = fakeIo();
    expect(await main(['--list-files', '--claude-dir', root], def.io)).toBe(0);
    expect(def.stdout()).not.toContain('history.jsonl');
  });
});

describe('main: --highlights', () => {
  function root(): string {
    const r = fixtureRoot();
    writeYearSources(r);
    return r;
  }

  it('prints only JSON on stdout, with aliases and no slash commands', async () => {
    const t = fakeIo();
    const out = tmpDir('br-out-');
    expect(
      await main(['--year', '2026', '--highlights', '--out', out, '--claude-dir', root()], t.io),
    ).toBe(0);
    const h = JSON.parse(t.stdout());
    expect(h.period).toBe('2026-01-01 .. 2026-10-11');
    expect(h.projects[0].name).toBe('Project A');
    expect(h.projects[0].prompts).toBe(6);
    expect(h.busiestDay.date).toBe('2026-03-02');
    expect(t.stdout()).not.toContain('secret-client-acme');
    expect(t.stdout()).not.toContain('/model opus');
    expect(readdirSync(out)).toEqual([]);
  });

  it('--include-names shows the folder name', async () => {
    const t = fakeIo();
    expect(
      await main(
        ['--year', '2026', '--highlights', '--include-names', '--claude-dir', root()],
        t.io,
      ),
    ).toBe(0);
    expect(JSON.parse(t.stdout()).projects[0].name).toBe('secret-client-acme');
  });

  it('names a project the same way as --json, for a month and for a year', async () => {
    const r = root();
    const run = async (args: string[]) => {
      const t = fakeIo();
      expect(await main([...args, '--include-names', '--claude-dir', r], t.io)).toBe(0);
      return JSON.parse(t.stdout());
    };
    const month = await run(['--month', '2026-10', '--json']);
    const monthExcerpt = await run(['--month', '2026-10', '--highlights']);
    expect(monthExcerpt.projects[0].name).toBe('secret-client-acme');
    expect(month.projects.top[0].name).toBe(monthExcerpt.projects[0].name);
    expect(month.sessions.longest.project).toBe('secret-client-acme');

    // A yearly export holds the recent window at its root: same names as year.projects.top.
    const year = await run(['--year', '2026', '--json']);
    const yearExcerpt = await run(['--year', '2026', '--highlights']);
    expect(year.year.projects.top[0].name).toBe('secret-client-acme');
    expect(year.projects.top[0].name).toBe(year.year.projects.top[0].name);
    expect(year.sessions.longest.project).toBe('secret-client-acme');
    expect(yearExcerpt.projects[0].name).toBe(year.year.projects.top[0].name);
  });

  it('works with --month and opens nothing but history.jsonl', async () => {
    const r = root();
    if (process.platform !== 'win32') {
      // A FIFO blocks any read: opening the cache or the transcripts would hang the test.
      rmSync(join(r, 'stats-cache.json'));
      execFileSync('mkfifo', [join(r, 'stats-cache.json')]);
    }
    const t = fakeIo();
    expect(await main(['--month', '2026-03', '--highlights', '--claude-dir', r], t.io)).toBe(0);
    const h = JSON.parse(t.stdout());
    expect(h.period).toBe('2026-03-01 .. 2026-03-31');
    expect(h.projects[0].prompts).toBe(3);
  });

  it('a missing history gives valid empty JSON and a warning', async () => {
    const t = fakeIo();
    expect(
      await main(['--year', '2026', '--highlights', '--claude-dir', tmpDir('br-empty-')], t.io),
    ).toBe(0);
    expect(JSON.parse(t.stdout())).toMatchObject({ projects: [], busiestDay: null });
    expect(t.stderr()).toContain('warning: history.jsonl not found or unreadable');
  });
});
