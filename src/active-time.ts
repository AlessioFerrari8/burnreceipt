/**
 * What: gap-based active time: sum of the gaps between consecutive timestamps
 * that are no longer than the idle threshold.
 * Why: wall-clock spans are mostly idle (a 40 h session can hold 3 h of work,
 * research 01 §4). The first event of a block counts 0. Timestamps are sorted
 * first because parallel streams write lines out of order (research 01 §3.7).
 */

export interface Gap {
  startMs: number;
  ms: number;
}

export function activeGaps(timestamps: number[], idleMs: number): Gap[] {
  const sorted = [...timestamps].sort((a, b) => a - b);
  const gaps: Gap[] = [];
  for (let i = 1; i < sorted.length; i++) {
    const gap = sorted[i] - sorted[i - 1];
    if (gap > 0 && gap <= idleMs) gaps.push({ startMs: sorted[i - 1], ms: gap });
  }
  return gaps;
}

export function activeMs(timestamps: number[], idleMs: number): number {
  let total = 0;
  for (const g of activeGaps(timestamps, idleMs)) total += g.ms;
  return total;
}
