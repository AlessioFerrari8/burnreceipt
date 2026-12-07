import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { type CliContext, DEFAULT_SEED, HELP_TEXT, parseCli } from '../src/cli';
import { DAY_MS, DEFAULT_OUT_DIR } from '../src/constants';
import { isUserError } from '../src/errors';

const NOW = Date.parse('2026-10-11T12:00:00Z');
const ctx = (o: Partial<CliContext> = {}): CliContext => ({
  env: {},
  nowMs: NOW,
  isTTY: true,
  homeDir: '/home/me',
  systemTz: 'UTC',
  ...o,
});

function errorOf(fn: () => unknown): Error {
  try {
    fn();
  } catch (err) {
    return err as Error;
  }
  throw new Error('expected an error');
}

describe('parseCli', () => {
  it('defaults: last 30 days, run mode, colors on a TTY', () => {
    const cfg = parseCli([], ctx());
    expect(cfg).toMatchObject({
      mode: 'run',
      periodKind: 'days',
      sinceMs: NOW - 30 * DAY_MS,
      untilMs: NOW,
      idleMs: 300_000,
      tz: 'UTC',
      color: true,
      includeNames: false,
      planUsd: null,
      demo: false,
      seed: DEFAULT_SEED,
      pricesFile: null,
      open: false,
    });
    expect(cfg.outDir).toBe(resolve(DEFAULT_OUT_DIR));
  });

  it('defaults --claude-dir to <home>/.claude and honors CLAUDE_CONFIG_DIR and the flag', () => {
    expect(parseCli([], ctx()).claudeDir).toBe(resolve(join('/home/me', '.claude')));
    expect(parseCli([], ctx({ env: { CLAUDE_CONFIG_DIR: '/data/claude' } })).claudeDir).toBe(
      resolve('/data/claude'),
    );
    expect(
      parseCli(['--claude-dir', '/x/y'], ctx({ env: { CLAUDE_CONFIG_DIR: '/data/claude' } }))
        .claudeDir,
    ).toBe(resolve('/x/y'));
  });

  it('--month uses local midnight of the given timezone', () => {
    const rome = parseCli(['--month', '2026-09', '--tz', 'Europe/Rome'], ctx());
    expect([rome.sinceMs, rome.untilMs]).toEqual([
      Date.parse('2026-08-31T22:00:00Z'),
      Date.parse('2026-09-30T22:00:00Z'),
    ]);
    const dec = parseCli(['--month', '2026-12'], ctx());
    expect([dec.sinceMs, dec.untilMs]).toEqual([
      Date.parse('2026-12-01T00:00:00Z'),
      Date.parse('2027-01-01T00:00:00Z'),
    ]);
    expect(dec.periodKind).toBe('month');
  });

  it('--month on the month in progress ends now, not on its last day', () => {
    const cfg = parseCli(['--month', '2026-10'], ctx());
    expect([cfg.sinceMs, cfg.untilMs]).toEqual([Date.parse('2026-10-01T00:00:00Z'), NOW]);
  });

  it('--year starts at local midnight of 1 January and ends now while in progress', () => {
    const cfg = parseCli(['--year', '2026', '--json'], ctx({ systemTz: 'Europe/Rome' }));
    expect(cfg.periodKind).toBe('year');
    expect([cfg.sinceMs, cfg.untilMs]).toEqual([Date.parse('2025-12-31T23:00:00Z'), NOW]);
    const past = parseCli(['--year', '2025', '--json'], ctx());
    expect([past.sinceMs, past.untilMs]).toEqual([
      Date.parse('2025-01-01T00:00:00Z'),
      Date.parse('2026-01-01T00:00:00Z'),
    ]);
    expect(parseCli(['--year', '2026', '--dry-run'], ctx()).mode).toBe('dryRun');
    expect(parseCli(['--year', '2026', '--list-files'], ctx()).mode).toBe('listFiles');
  });

  it('--year rejects other shapes, early years and unsupported combinations', () => {
    const msg = (argv: string[]) => errorOf(() => parseCli(argv, ctx())).message;
    expect(msg(['--year', '26', '--json'])).toBe('--year must look like 2026, got "26"');
    expect(msg(['--year', '2026-01', '--json'])).toBe('--year must look like 2026, got "2026-01"');
    expect(msg(['--year', '1969', '--json'])).toBe('--year must be 1970 or later, got "1969"');
    expect(msg(['--year', '2026', '--month', '2026-09', '--json'])).toBe(
      'Use only one of --days, --month, --year, --all.',
    );
    expect(msg(['--year', '2026', '--all', '--json'])).toBe(
      'Use only one of --days, --month, --year, --all.',
    );
    expect(msg(['--year', '2026'])).toBe(
      '--year prints JSON only for now: add --json or --highlights.',
    );
    expect(parseCli(['--demo', '--year', '2026', '--json'], ctx())).toMatchObject({
      demo: true,
      periodKind: 'year',
    });
    expect(msg(['--demo', '--year', '2026'])).toBe(
      '--year prints JSON only for now: add --json or --highlights.',
    );
    expect(isUserError(errorOf(() => parseCli(['--year', '26', '--json'], ctx())))).toBe(true);
  });

  it('--all, --days, --idle, --plan, --seed, --include-names, --prices, --open', () => {
    expect(parseCli(['--all'], ctx()).sinceMs).toBe(0);
    const cfg = parseCli(
      [
        '--days',
        '7',
        '--idle',
        '10',
        '--plan',
        '200',
        '--seed',
        '7',
        '--include-names',
        '--prices',
        'p.json',
        '--open',
      ],
      ctx(),
    );
    expect(cfg).toMatchObject({
      sinceMs: NOW - 7 * DAY_MS,
      idleMs: 600_000,
      planUsd: 200,
      seed: 7,
      includeNames: true,
      pricesFile: resolve('p.json'),
      open: true,
    });
  });

  it('modes', () => {
    expect(parseCli(['--json'], ctx()).mode).toBe('json');
    expect(parseCli(['--dry-run'], ctx()).mode).toBe('dryRun');
    expect(parseCli(['--list-files'], ctx()).mode).toBe('listFiles');
    expect(parseCli(['-h'], ctx()).mode).toBe('help');
    expect(parseCli(['-v'], ctx()).mode).toBe('version');
    expect(parseCli(['--demo'], ctx()).demo).toBe(true);
  });

  it('rejects conflicting flags', () => {
    expect(errorOf(() => parseCli(['--days', '7', '--month', '2026-09'], ctx())).message).toMatch(
      /only one of --days/,
    );
    expect(errorOf(() => parseCli(['--json', '--dry-run'], ctx())).message).toMatch(
      /only one of --json/,
    );
    expect(errorOf(() => parseCli(['--demo', '--list-files'], ctx())).message).toMatch(
      /--demo reads no files/,
    );
  });

  it('rejects bad values as user errors', () => {
    const bad = [
      ['--days', '0'],
      ['--days', 'abc'],
      ['--days', '1.5'],
      ['--days', '99999'],
      ['--month', '2026-13'],
      ['--month', '26-09'],
      ['--tz', 'Mars/Base'],
      ['--idle', '-1'],
      ['--plan', 'x'],
      ['--seed', '-3'],
      ['--bogus'],
      ['extra-positional'],
    ];
    for (const argv of bad)
      expect(isUserError(errorOf(() => parseCli(argv, ctx()))), argv.join(' ')).toBe(true);
  });

  it('turns colors off for NO_COLOR, --no-color, non-TTY and --json', () => {
    expect(parseCli([], ctx({ env: { NO_COLOR: '1' } })).color).toBe(false);
    expect(parseCli(['--no-color'], ctx()).color).toBe(false);
    expect(parseCli([], ctx({ isTTY: false })).color).toBe(false);
    expect(parseCli(['--json'], ctx()).color).toBe(false);
  });

  it('--highlights is its own mode and needs --year or --month', () => {
    const msg = (argv: string[]) => errorOf(() => parseCli(argv, ctx())).message;
    expect(parseCli(['--year', '2026', '--highlights'], ctx()).mode).toBe('highlights');
    expect(parseCli(['--month', '2026-09', '--highlights'], ctx()).color).toBe(false);
    expect(msg(['--year', '2026', '--highlights', '--json'])).toBe(
      'Use only one of --json, --highlights, --dry-run, --list-files.',
    );
    expect(msg(['--highlights'])).toBe('--highlights needs --year or --month.');
    expect(msg(['--days', '7', '--highlights'])).toBe('--highlights needs --year or --month.');
    expect(msg(['--demo', '--year', '2026', '--highlights'])).toBe(
      '--demo does not support --highlights.',
    );
  });

  it('HELP_TEXT lists every flag', () => {
    for (const flag of [
      '--days',
      '--month',
      '--year',
      '--all',
      '--json',
      '--highlights',
      '--demo',
      '--seed',
      '--dry-run',
      '--list-files',
      '--out',
      '--include-names',
      '--plan',
      '--prices',
      '--idle',
      '--tz',
      '--claude-dir',
      '--no-color',
      '--open',
      '--help',
      '--version',
    ]) {
      expect(HELP_TEXT).toContain(flag);
    }
  });

  it('turns hostile or odd input into one-line user errors', () => {
    const bad = [
      ['--days'],
      ['--days', '--json'],
      ['--month', '-5'],
      ['--', 'x'],
      ['--json=1'],
      ['-hx'],
      ['--days', '7', '--days', '8'],
      ['--out', ''],
      ['--prices', ' '],
      ['--claude-dir', ''],
      ['--tz', ''],
      ['--month', ''],
      ['--days', ' 7'],
      ['--days', '1e2'],
      ['--idle', '0x10'],
      ['--idle', '1e3'],
      ['--idle', 'Infinity'],
      ['--idle', '9'.repeat(400)],
      ['--plan', '-5'],
      ['--plan', '0'],
      ['--seed', String(2 ** 32)],
      ['--month', '0099-01'],
      ['--month', '2026-00'],
      ['--month', '2026-9'],
    ];
    for (const argv of bad) {
      const err = errorOf(() => parseCli(argv, ctx()));
      expect(isUserError(err), argv.join(' ')).toBe(true);
      expect(err.message, argv.join(' ')).not.toContain('\n');
    }
  });

  it('names the offending flag in parser errors', () => {
    expect(errorOf(() => parseCli(['--bogus'], ctx())).message).toMatch(
      /Unknown option '--bogus'.*--help/,
    );
    expect(errorOf(() => parseCli(['--days', '7', '--days', '8'], ctx())).message).toMatch(
      /--days.*more than once/,
    );
    expect(errorOf(() => parseCli(['--out', ''], ctx())).message).toMatch(/--out.*empty/);
    expect(errorOf(() => parseCli(['--days'], ctx())).message).toMatch(
      /--days.*missing\. Run with --help/,
    );
  });

  it('accepts a bare -- separator, inline values and a decimal --idle', () => {
    expect(parseCli(['--'], ctx()).mode).toBe('run');
    expect(parseCli(['--days=7'], ctx()).sinceMs).toBe(NOW - 7 * DAY_MS);
    expect(parseCli(['--idle', '0.5'], ctx()).idleMs).toBe(30_000);
    expect(parseCli(['--seed', String(2 ** 32 - 1)], ctx()).seed).toBe(2 ** 32 - 1);
    expect(parseCli(['--days', '3650'], ctx()).sinceMs).toBe(NOW - 3650 * DAY_MS);
  });

  it('ignores an empty CLAUDE_CONFIG_DIR', () => {
    expect(parseCli([], ctx({ env: { CLAUDE_CONFIG_DIR: '' } })).claudeDir).toBe(
      resolve(join('/home/me', '.claude')),
    );
  });

  it('--help and --version win over bad option values', () => {
    expect(parseCli(['--days', '0', '--help'], ctx()).mode).toBe('help');
    expect(parseCli(['--tz', 'Mars/Base', '-v'], ctx()).mode).toBe('version');
  });
});
