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
