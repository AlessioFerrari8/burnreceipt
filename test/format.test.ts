/**
 * What: tests for the shared number, money, duration and width formatters.
 * Why: these strings appear on every card and in the terminal; they must be
 * locale-independent and never show NaN/Infinity (Review Focus 9 and 11).
 */
import { describe, expect, it } from 'vitest';
import {
  formatCount,
  formatDuration,
  formatPct,
  formatRatio,
  formatUsd,
  truncate,
} from '../src/format';

const MIN = 60_000;

describe('format', () => {
  it('formats durations', () => {
    expect(formatDuration(0)).toBe('0m');
    expect(formatDuration(20_000)).toBe('<1m');
    expect(formatDuration(45 * MIN)).toBe('45m');
    expect(formatDuration(65 * MIN)).toBe('1h 05m');
    expect(formatDuration((70 * 60 + 36) * MIN)).toBe('70h 36m');
    expect(formatDuration(Number.NaN)).toBe('0m');
  });

  it('formats counts with 3 significant digits', () => {
    expect(formatCount(0)).toBe('0');
    expect(formatCount(543)).toBe('543');
    expect(formatCount(1000)).toBe('1k');
    expect(formatCount(9_400)).toBe('9.4k');
    expect(formatCount(21_200)).toBe('21.2k');
    expect(formatCount(158_000)).toBe('158k');
    expect(formatCount(999_999)).toBe('1M');
    expect(formatCount(11_700_000)).toBe('11.7M');
    expect(formatCount(2_970_000_000)).toBe('2.97B');
    expect(formatCount(Number.POSITIVE_INFINITY)).toBe('0');
  });

  it('formatCount and formatUsd ignore the system locale', () => {
    expect(formatCount(1_234_567)).toBe('1.23M');
    expect(formatUsd(1552)).toBe('$1,552.00');
    expect(formatUsd(0)).toBe('$0.00');
    expect(formatUsd(0.04608)).toBe('$0.05');
  });

  it('formats percentages and ratios', () => {
    expect(formatPct(0.614)).toBe('61%');
    expect(formatPct(Number.NaN)).toBe('0%');
    expect(formatRatio(7.76)).toBe('7.8x');
  });

  it('truncates with an ellipsis', () => {
    expect(truncate('abcdef', 4)).toBe('abc…');
    expect(truncate('ab', 4)).toBe('ab');
    expect(truncate('abc', 1)).toBe('…');
    expect(truncate('abc', 0)).toBe('');
  });

  it('handles rounding boundaries and odd inputs', () => {
    expect(formatCount(999.6)).toBe('1k');
    expect(formatCount(999_950)).toBe('1M');
    expect(formatCount(999_499)).toBe('999k');
    expect(formatDuration(59.5 * MIN)).toBe('1h 00m');
    expect(formatDuration(30_000)).toBe('1m');
    expect(formatUsd(-0)).toBe('$0.00');
    expect(truncate('😀😀😀', 2)).toBe('😀…');
    expect(truncate('abc', Number.NaN)).toBe('');
  });
});
