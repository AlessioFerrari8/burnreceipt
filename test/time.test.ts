import { describe, expect, it } from 'vitest';
import {
  addDays,
  daysBetween,
  isValidTimeZone,
  localMidnight,
  localParts,
  weekdayOfDate,
} from '../src/time';

describe('time helpers', () => {
  it('localParts in UTC', () => {
    expect(localParts(Date.parse('2026-10-01T10:20:00Z'), 'UTC')).toEqual({
      date: '2026-10-01',
      hour: 10,
      weekday: 3,
    });
  });

  it('localParts crosses the date line in Pacific/Auckland (UTC+13 in October)', () => {
    expect(localParts(Date.parse('2026-10-10T12:30:00Z'), 'Pacific/Auckland')).toEqual({
      date: '2026-10-11',
      hour: 1,
      weekday: 6,
    });
  });

  it('midnight is hour 0, never 24', () => {
    expect(localParts(Date.parse('2026-10-11T00:00:00Z'), 'UTC').hour).toBe(0);
  });

  it('localMidnight in UTC and Europe/Rome', () => {
    expect(localMidnight('2026-10-01', 'UTC')).toBe(Date.parse('2026-10-01T00:00:00Z'));
    expect(localMidnight('2026-10-01', 'Europe/Rome')).toBe(Date.parse('2026-09-30T22:00:00Z'));
  });

  it('localMidnight is correct on a DST start day (Auckland 2026-09-27, still +12 at midnight)', () => {
    expect(localMidnight('2026-09-27', 'Pacific/Auckland')).toBe(
      Date.parse('2026-09-26T12:00:00Z'),
    );
    expect(localMidnight('2026-09-28', 'Pacific/Auckland')).toBe(
      Date.parse('2026-09-27T11:00:00Z'),
    );
  });

  it('localMidnight returns the transition instant when DST skips 00:00', () => {
    // Expected instants checked against Intl: the clock jumps from 23:59:59 to 01:00.
    expect(localMidnight('2026-09-06', 'America/Santiago')).toBe(
      Date.parse('2026-09-06T04:00:00Z'),
    );
    expect(localMidnight('2026-03-08', 'America/Havana')).toBe(Date.parse('2026-03-08T05:00:00Z'));
    expect(localMidnight('2026-03-29', 'Atlantic/Azores')).toBe(Date.parse('2026-03-29T01:00:00Z'));
  });

  it('localMidnight returns the first 00:00 when DST repeats midnight (Asia/Gaza 2021-10-29)', () => {
    // 01:00 +03 fell back to 00:00 +02, so 00:00 local happened at 21:00Z and 22:00Z.
    expect(localMidnight('2021-10-29', 'Asia/Gaza')).toBe(Date.parse('2021-10-28T21:00:00Z'));
  });

  it('localMidnight is the first instant of every day of a year in several zones', () => {
    const zones = ['UTC', 'Europe/Rome', 'America/Santiago', 'Asia/Kathmandu', 'Pacific/Auckland'];
    const wrong: string[] = [];
    for (const tz of zones) {
      for (let d = '2026-01-01'; d <= '2026-12-31'; d = addDays(d, 1)) {
        const m = localMidnight(d, tz);
        // 1000 ms: Intl resolution is one second, so this is the previous representable instant.
        if (localParts(m, tz).date !== d || localParts(m - 1000, tz).date === d)
          wrong.push(`${tz} ${d}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it('calendar arithmetic', () => {
    expect(addDays('2026-09-30', 1)).toBe('2026-10-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(daysBetween('2026-09-30', '2026-10-02')).toBe(2);
    expect(weekdayOfDate('2026-10-11')).toBe(6); // Sunday
    expect(weekdayOfDate('2026-10-12')).toBe(0); // Monday
  });

  it('validates time zones', () => {
    expect(isValidTimeZone('Europe/Rome')).toBe(true);
    expect(isValidTimeZone('Mars/Base')).toBe(false);
  });
});
