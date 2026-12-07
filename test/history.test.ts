/**
 * What: tests for the history.jsonl reader (range, filters, malformed lines, file errors).
 * Why: the file is Claude Code's own prompt log; the reader must never throw, never expose pasted
 * content or text unless asked, and must say what it skipped without naming any path.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readHistory } from '../src/sources/history';
import { tmpDir } from './helpers/pipeline';

const T = 1_780_000_000_000;
const RANGE = { sinceMs: T, untilMs: T + 1000 };

type Row = Record<string, unknown>;
const row = (over: Row = {}): Row => ({
  display: 'hello',
  pastedContents: { 1: { content: 'SECRET' } },
  project: '/home/x/repo',
  sessionId: 's1',
  timestamp: T + 10,
  ...over,
});

function dirWith(lines: (Row | string)[]): string {
  const dir = tmpDir();
  const body = lines.map((l) => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n');
  writeFileSync(join(dir, 'history.jsonl'), body + '\n');
  return dir;
}

async function read(lines: (Row | string)[], withText = false, range = RANGE) {
  const warnings: string[] = [];
  const dir = dirWith(lines);
  const res = await readHistory(dir, range, { withText }, warnings);
  return { res, warnings, dir };
}

describe('readHistory', () => {
  it('keeps entries in [since, until)', async () => {
    const { res } = await read([
      row({ timestamp: T - 1 }),
      row({ timestamp: T }),
      row({ timestamp: T + 999 }),
      row({ timestamp: T + 1000 }),
    ]);
    expect(res.entries.map((e) => e.ts)).toEqual([T, T + 999]);
    expect(res.skipped).toBe(0);
  });

  it('returns text only when withText', async () => {
    const off = await read([row({ display: 'a prompt' })]);
    expect(off.res.entries[0].text).toBeUndefined();
    expect('text' in off.res.entries[0]).toBe(false);
    const on = await read([row({ display: 'a prompt' })], true);
    expect(on.res.entries[0].text).toBe('a prompt');
    expect(JSON.stringify(on.res)).not.toContain('SECRET');
  });

  it('skips lines without project or numeric timestamp and counts them', async () => {
    const { res, warnings } = await read([
      row({ timestamp: 1_777_102_249 }), // seconds, not ms
      row({ timestamp: '1780000000010' }),
      row({ timestamp: T + 1.5 }),
      row({ project: undefined }),
      row({ project: '' }),
      row({ display: 5 }),
      row({ timestamp: undefined }),
      row(),
    ]);
    expect(res.entries).toHaveLength(1);
    expect(res.skipped).toBe(7);
    expect(warnings).toEqual(['history.jsonl: 7 malformed lines skipped.']);
  });

  it('counts broken JSON and non-object lines', async () => {
    const { res, warnings } = await read(['{not json', '[1,2]', '"x"', 'null', row()]);
    expect(res.entries).toHaveLength(1);
    expect(res.skipped).toBe(4);
    expect(warnings).toEqual(['history.jsonl: 4 malformed lines skipped.']);
  });

  it('uses singular in the warning and no warning when nothing is skipped', async () => {
    const one = await read(['{bad', row()]);
    expect(one.warnings).toEqual(['history.jsonl: 1 malformed line skipped.']);
    const none = await read([row()]);
    expect(none.warnings).toEqual([]);
  });

  it('maps a missing sessionId to null and keeps the line', async () => {
    const { res } = await read([row({ sessionId: undefined }), row({ sessionId: '' })]);
    expect(res.entries.map((e) => e.session)).toEqual([null, null]);
    expect(res.skipped).toBe(0);
  });

  it('drops harness lines without counting them', async () => {
    const { res } = await read([
      row({ display: '[Request interrupted by user]' }),
      row({ display: '<command-name>/clear</command-name>' }),
      row({ display: 'real prompt' }),
    ]);
    expect(res.entries).toHaveLength(1);
    expect(res.skipped).toBe(0);
  });

  it('drops slash commands but keeps path-like and empty prompts', async () => {
    const { res } = await read(
      [
        row({ display: '/usage' }),
        row({ display: '/model opus' }),
        row({ display: '  /superpowers:brainstorming idea' }),
        row({ display: '/graphify .' }),
        row({ display: '/home/x/file.ts fix this' }),
        row({ display: 'plain' }),
        row({ display: '   ' }),
      ],
      true,
    );
    expect(res.entries.map((e) => e.text)).toEqual(['/home/x/file.ts fix this', 'plain', '   ']);
    expect(res.skipped).toBe(0);
  });

  it('sorts entries by ts ascending', async () => {
    const { res } = await read([
      row({ timestamp: T + 30 }),
      row({ timestamp: T + 10 }),
      row({ timestamp: T + 20 }),
    ]);
    expect(res.entries.map((e) => e.ts)).toEqual([T + 10, T + 20, T + 30]);
  });

  it('returns project as written in the file', async () => {
    const { res } = await read([row({ project: '/home/x/repo' })]);
    expect(res.entries[0]).toMatchObject({ project: '/home/x/repo', session: 's1' });
  });

  it('missing file gives empty result and one warning without the path', async () => {
    const dir = tmpDir();
    const warnings: string[] = [];
    const res = await readHistory(dir, RANGE, { withText: false }, warnings);
    expect(res).toEqual({ entries: [], skipped: 0 });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/^history\.jsonl not found or unreadable/);
    expect(warnings[0]).not.toContain(dir);
  });

  it('a directory named history.jsonl is treated as unreadable', async () => {
    const dir = tmpDir();
    mkdirSync(join(dir, 'history.jsonl'));
    const warnings: string[] = [];
    const res = await readHistory(dir, RANGE, { withText: false }, warnings);
    expect(res).toEqual({ entries: [], skipped: 0 });
    expect(warnings).toHaveLength(1);
  });

  it('warnings never contain the tmp dir', async () => {
    const { warnings, dir } = await read(['{bad']);
    expect(warnings.join('\n')).not.toContain(dir);
  });
});
