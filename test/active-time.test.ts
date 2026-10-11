import { describe, expect, it } from 'vitest';
import { activeGaps, activeMs } from '../src/active-time';

const MIN = 60_000;

describe('active time', () => {
  it('is zero for zero or one timestamp', () => {
    expect(activeMs([], 5 * MIN)).toBe(0);
    expect(activeMs([1000], 5 * MIN)).toBe(0);
  });

  it('sums gaps up to the idle threshold, inclusive', () => {
    expect(activeMs([0, MIN, 2 * MIN], 5 * MIN)).toBe(2 * MIN);
    expect(activeMs([0, 5 * MIN], 5 * MIN)).toBe(5 * MIN);
  });

  it('drops gaps longer than the threshold', () => {
    expect(activeMs([0, MIN, 20 * MIN, 21 * MIN], 5 * MIN)).toBe(2 * MIN);
  });

  it('sorts out-of-order timestamps first (parallel streams write out of order)', () => {
    expect(activeMs([2 * MIN, 0, MIN], 5 * MIN)).toBe(2 * MIN);
  });

  it('does not double count duplicate timestamps', () => {
    expect(activeMs([0, 0, MIN, MIN], 5 * MIN)).toBe(MIN);
  });

  it('reports where each counted gap starts', () => {
    expect(activeGaps([MIN, 0, 30 * MIN], 5 * MIN)).toEqual([{ startMs: 0, ms: MIN }]);
  });
});
