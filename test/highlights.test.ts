import { describe, expect, it } from 'vitest';
import { DEFAULT_IDLE_MS } from '../src/constants';
import { buildHighlights, HIGHLIGHTS_MAX_BYTES, SNIPPET_CHARS } from '../src/highlights';
import { PRICES } from '../src/prices';
import type { HistoryEntry } from '../src/sources/history';
import { buildYear } from '../src/year';

const T0 = Date.parse('2026-03-02T09:00:00.000Z');
const MIN = 60_000;
const DAY = 86_400_000;
const opts = { includeNames: false, tz: 'UTC', period: '2026-01-01 .. 2026-12-31' };

function e(
  ts: number,
  text: string | undefined,
  session: string | null = 's1',
  project = '/home/u/alpha',
): HistoryEntry {
  return { ts, project, session, ...(text === undefined ? {} : { text }) };
}

describe('buildHighlights', () => {
  it('openers are the first prompt of each session, cut at 200 chars with …', () => {
    const long = 'word '.repeat(100);
    const h = buildHighlights(
      [
        e(T0, long, 's1'),
        e(T0 + MIN, 'second prompt here', 's1'),
        e(T0 + 2 * MIN, 'other session start', 's2'),
      ],
      opts,
    );
    const openers = h.projects[0].openers;
    expect(openers).toHaveLength(2);
    const cut = openers.find((o) => o.startsWith('word'));
    expect(Array.from(cut ?? '')).toHaveLength(SNIPPET_CHARS);
    expect(cut?.endsWith('…')).toBe(true);
    expect(openers).toContain('other session start');
    expect(openers).not.toContain('second prompt here');
  });

  it('at most 5 projects and 8 openers each, longest sessions first', () => {
    const entries: HistoryEntry[] = [];
    for (let s = 0; s < 10; s++) {
      for (let k = 0; k <= s; k++)
        entries.push(e(T0 + s * 10 * MIN + k * MIN, `session ${s} prompt ${k}`, `s${s}`));
    }
    for (let p = 0; p < 7; p++)
      entries.push(e(T0 + DAY + p, `lone prompt ${p}`, `p${p}`, `/x/proj${p}`));
    const h = buildHighlights(entries, opts);
    expect(h.projects).toHaveLength(5);
    expect(h.projects[0].name).toBe('Project A');
    expect(h.projects[0].prompts).toBe(55);
    expect(h.projects[0].openers).toHaveLength(8);
    expect(h.projects[0].openers[0]).toBe('session 9 prompt 0');
    expect(h.projects[0].openers[7]).toBe('session 2 prompt 0');
    expect(h.projects[0].activeDays).toBe(1);
    expect(h.projects[0].firstDay).toBe('2026-03-02');
  });

  it('output JSON stays under 15 000 bytes', () => {
    const entries: HistoryEntry[] = [];
    for (let s = 0; s < 2000; s++)
      entries.push(e(T0 + s * MIN, `è${s} ${'日本語 è'.repeat(100)}`, `s${s}`, `/x/p${s % 7}`));
    const h = buildHighlights(entries, opts);
    expect(Buffer.byteLength(JSON.stringify(h, null, 2), 'utf8')).toBeLessThanOrEqual(
      HIGHLIGHTS_MAX_BYTES,
    );
    expect(h.projects.some((p) => p.openers.length > 0)).toBe(true);
  });

  it('drops slash commands and single-word prompts', () => {
    const h = buildHighlights(
      [
        e(T0, '/clear'),
        e(T0 + MIN, 'ok'),
        e(T0 + 2 * MIN, '/model opus'),
        e(T0 + 3 * MIN, 'fix the login bug'),
      ],
      opts,
    );
    expect(h.projects[0].openers).toEqual(['fix the login bug']);
    expect(h.projects[0].prompts).toBe(4);
  });

  it('names are aliases unless includeNames', () => {
    const entries = [e(T0, 'hello there world', 's1', '/home/u/secret-client')];
    expect(buildHighlights(entries, opts).projects[0].name).toBe('Project A');
    expect(buildHighlights(entries, { ...opts, includeNames: true }).projects[0].name).toBe(
      'secret-client',
    );
  });

  it('cleans a project name exactly like the yearly stats, so the agent can match them', () => {
    const entries = [e(T0, 'hello there world', 's1', '/home/u/my  odd\tapp\u0007')];
    const h = buildHighlights(entries, { ...opts, includeNames: true });
    const y = buildYear({
      year: 2026,
      tz: 'UTC',
      idleMs: DEFAULT_IDLE_MS,
      includeNames: true,
      nowMs: Date.parse('2026-12-31T12:00:00Z'),
      history: entries,
      cache: null,
      recent: null,
      prices: PRICES,
      warnings: [],
    });
    expect(h.projects[0].name).toBe('my odd app');
    expect(y.projects.top[0].name).toBe('my odd app');
  });

  it('strips control characters, placeholders and newlines', () => {
    const h = buildHighlights(
      [e(T0, '[Image #1] a\nb\u001b[31m‮ c [Pasted text #2 +5 lines] d')],
      opts,
    );
    expect(h.projects[0].openers).toEqual(['a b[31m c d']);
  });

  it('busiestDay is the day with most entries, older day on ties', () => {
    const entries = [
      e(T0, 'first day one', 's1'),
      e(T0 + MIN, 'first day two', 's1'),
      e(T0 + DAY, 'second day one', 's2'),
      e(T0 + DAY + MIN, 'second day two', 's2'),
    ];
    const h = buildHighlights(entries, opts);
    expect(h.busiestDay).toEqual({ date: '2026-03-02', openers: ['first day one'] });
    expect(h.period).toBe(opts.period);
  });

  it('empty input gives no projects and no busiest day', () => {
    expect(buildHighlights([], opts)).toEqual({
      period: opts.period,
      projects: [],
      busiestDay: null,
    });
  });
});
