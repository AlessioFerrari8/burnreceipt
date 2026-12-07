import { describe, expect, it } from 'vitest';
import {
  calibrateTailMs,
  DEFAULT_TAIL_MS,
  estimateActiveMs,
  estimateDayMs,
} from '../src/estimate-hours';
import type { HistoryEntry } from '../src/sources/history';
import { addDays, localMidnight } from '../src/time';

const MIN = 60_000;
const TZ = 'Europe/Rome';

function entry(minutes: number, session: string | null, project = '/p', base = 0): HistoryEntry {
  return { ts: base + minutes * MIN, project, session };
}

/** Local noon of a date, far from midnight in any timezone used here. */
function noon(date: string): number {
  return localMidnight(date, TZ) + 12 * 60 * MIN;
}

/** One burst per day (prompts at +0/+2/+4 min = 4 min of gaps), 6 days from 2026-01-05. */
function dayBursts(): { entries: HistoryEntry[]; dates: string[] } {
  const dates = Array.from({ length: 6 }, (_, i) => addDays('2026-01-05', i));
  const entries = dates.flatMap((d) => [0, 2, 4].map((m) => entry(m, `s-${d}`, '/p', noon(d))));
  return { entries, dates };
}

describe('estimateActiveMs', () => {
  it('groups by session and sums gaps under idle, plus one tail per burst', () => {
    const entries = [entry(0, 's'), entry(2, 's'), entry(4, 's')];
    expect(estimateActiveMs(entries, 5 * MIN, 4 * MIN)).toBe(8 * MIN);
  });

  it('a gap over idle starts a new burst with its own tail', () => {
    const entries = [entry(0, 's'), entry(2, 's'), entry(20, 's'), entry(21, 's')];
    // burst 1: 0..2 + 4 tail = 6; burst 2: 20..21 + 4 tail = 5
    expect(estimateActiveMs(entries, 5 * MIN, 4 * MIN)).toBe(11 * MIN);
  });

  it('keeps a gap equal to idle in the same burst', () => {
    const entries = [entry(0, 's'), entry(5, 's')];
    expect(estimateActiveMs(entries, 5 * MIN, 4 * MIN)).toBe(9 * MIN);
  });

  it('entries without session are grouped by project', () => {
    const entries = [entry(0, null, 'p1'), entry(10, null, 'p1'), entry(5, null, 'p2')];
    // p1: two bursts (0..4, 10..14), p2: 5..9 -> union 0..4, 5..9, 10..14 = 12
    // (a single group would bridge the 5 min gaps and give 14)
    expect(estimateActiveMs(entries, 5 * MIN, 4 * MIN)).toBe(12 * MIN);
  });

  it('a sessionId equal to a project path stays a different group', () => {
    // session x: 0 and 6 min (gap over idle, two bursts); project x: 3 min.
    // tail 0 keeps only gaps: separate groups give 0, one merged group would give 6.
    const entries = [entry(0, 'x'), entry(3, null, 'x'), entry(6, 'x')];
    expect(estimateActiveMs(entries, 5 * MIN, 0)).toBe(0);
  });

  it('does not count parallel sessions twice', () => {
    const entries = [entry(0, 'A'), entry(2, 'A'), entry(4, 'A'), entry(1, 'B'), entry(3, 'B')];
    expect(estimateActiveMs(entries, 5 * MIN, 4 * MIN)).toBe(8 * MIN);
  });

  it('gives the same result for unsorted input', () => {
    const sorted = [entry(0, 's'), entry(2, 's'), entry(20, 's'), entry(1, 't')];
    const shuffled = [sorted[2], sorted[0], sorted[3], sorted[1]];
    expect(estimateActiveMs(shuffled, 5 * MIN, 4 * MIN)).toBe(
      estimateActiveMs(sorted, 5 * MIN, 4 * MIN),
    );
  });

  it('is zero for no entries', () => {
    expect(estimateActiveMs([], 5 * MIN, 4 * MIN)).toBe(0);
  });
});

describe('estimateDayMs', () => {
  it('splits an interval at local midnight', () => {
    const start = localMidnight('2026-01-10', TZ) + (23 * 60 + 58) * MIN;
    const entries: HistoryEntry[] = [{ ts: start, project: '/p', session: 's' }];
    const days = estimateDayMs(entries, 5 * MIN, 4 * MIN, TZ);
    expect(days).toEqual({ '2026-01-10': 2 * MIN, '2026-01-11': 2 * MIN });
    expect(Object.values(days).reduce((a, b) => a + b, 0)).toBe(
      estimateActiveMs(entries, 5 * MIN, 4 * MIN),
    );
  });

  it('sums to estimateActiveMs for any timezone', () => {
    const { entries } = dayBursts();
    for (const tz of ['UTC', 'Europe/Rome', 'America/Los_Angeles', 'Asia/Kolkata']) {
      const total = Object.values(estimateDayMs(entries, 5 * MIN, 6 * MIN, tz)).reduce(
        (a, b) => a + b,
        0,
      );
      expect(total).toBe(estimateActiveMs(entries, 5 * MIN, 6 * MIN));
    }
  });

  it('returns sorted keys and an empty object for no entries', () => {
    expect(estimateDayMs([], 5 * MIN, 4 * MIN, TZ)).toEqual({});
    const { entries } = dayBursts();
    const keys = Object.keys(estimateDayMs([...entries].reverse(), 5 * MIN, 4 * MIN, TZ));
    expect(keys).toEqual([...keys].sort());
  });

  it('omits days with zero estimated time', () => {
    const entries = [entry(0, 's', '/p', noon('2026-01-05'))];
    expect(estimateDayMs(entries, 5 * MIN, 0, TZ)).toEqual({});
  });
});

describe('calibrateTailMs', () => {
  it('calibrate picks the tail that best matches exact days', () => {
    const { entries, dates } = dayBursts();
    const exact = Object.fromEntries(dates.map((d) => [d, 4 * MIN + 6 * MIN]));
    expect(calibrateTailMs(entries, exact, 5 * MIN, TZ)).toEqual({ tailMs: 6 * MIN, days: 6 });
  });

  it('calibrate falls back to DEFAULT_TAIL_MS with fewer than 5 overlapping days', () => {
    const { entries, dates } = dayBursts();
    const exact = Object.fromEntries(dates.slice(0, 4).map((d) => [d, 10 * MIN]));
    expect(calibrateTailMs(entries, exact, 5 * MIN, TZ)).toEqual({
      tailMs: DEFAULT_TAIL_MS,
      days: 4,
    });
  });

  it('ignores days that exist only in the exact source', () => {
    const { entries, dates } = dayBursts();
    const exact = Object.fromEntries(dates.map((d) => [d, 10 * MIN]));
    exact['2025-06-01'] = 99 * MIN;
    exact['2025-06-02'] = 99 * MIN;
    expect(calibrateTailMs(entries, exact, 5 * MIN, TZ)).toEqual({ tailMs: 6 * MIN, days: 6 });
  });

  it('ignores non-finite exact values', () => {
    const { entries, dates } = dayBursts();
    const exact: Record<string, number> = Object.fromEntries(dates.map((d) => [d, 10 * MIN]));
    exact[dates[0]] = Number.NaN;
    expect(calibrateTailMs(entries, exact, 5 * MIN, TZ)).toEqual({ tailMs: 6 * MIN, days: 5 });
  });

  it('on equal error the smallest tail wins', () => {
    // one prompt per day: estimate = tail. Three days exact 2 min, three exact 4 min:
    // error is flat for any tail between 2 and 4 min.
    const dates = Array.from({ length: 6 }, (_, i) => addDays('2026-01-05', i));
    const entries = dates.map((d) => entry(0, `s-${d}`, '/p', noon(d)));
    const exact = Object.fromEntries(dates.map((d, i) => [d, (i < 3 ? 2 : 4) * MIN]));
    expect(calibrateTailMs(entries, exact, 5 * MIN, TZ)).toEqual({ tailMs: 2 * MIN, days: 6 });
  });

  it('returns the default and zero days for no entries', () => {
    expect(calibrateTailMs([], { '2026-01-05': MIN }, 5 * MIN, TZ)).toEqual({
      tailMs: DEFAULT_TAIL_MS,
      days: 0,
    });
  });
});
