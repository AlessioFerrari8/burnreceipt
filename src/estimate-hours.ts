/**
 * What: estimates active time from prompt timestamps alone, and calibrates the
 * per-burst tail against the days that also have exact transcript time.
 * Why: days before the transcripts start only have history.jsonl (prompts, no
 * replies), so each burst of prompts is credited its gaps plus a tail for the
 * unseen work after the last prompt. Bursts are built per session (per project
 * when there is none) and then merged, so parallel sessions are not counted
 * twice, the same way the exact timeline is global.
 */

import type { HistoryEntry } from './sources/history';
import { addDays, localMidnight, localParts } from './time';

export const DEFAULT_TAIL_MS = 4 * 60_000;

const MIN_CALIBRATION_DAYS = 5;
const MAX_CALIBRATION_TAIL_MS = 30 * 60_000;
const CALIBRATION_STEP_MS = 60_000;

type Interval = [start: number, end: number];

/** Bursts of every group as intervals [first ts, last ts + tail], merged. */
function mergedIntervals(entries: HistoryEntry[], idleMs: number, tailMs: number): Interval[] {
  const groups = new Map<string, number[]>();
  for (const e of entries) {
    const key = e.session !== null ? `s:${e.session}` : `p:${e.project}`;
    const list = groups.get(key);
    if (list) list.push(e.ts);
    else groups.set(key, [e.ts]);
  }

  const intervals: Interval[] = [];
  for (const timestamps of groups.values()) {
    timestamps.sort((a, b) => a - b);
    let start = timestamps[0];
    let last = start;
    for (let i = 1; i < timestamps.length; i++) {
      if (timestamps[i] - last > idleMs) {
        intervals.push([start, last + tailMs]);
        start = timestamps[i];
      }
      last = timestamps[i];
    }
    intervals.push([start, last + tailMs]);
  }

  intervals.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged: Interval[] = [];
  for (const iv of intervals) {
    const prev = merged[merged.length - 1];
    if (prev && iv[0] <= prev[1]) prev[1] = Math.max(prev[1], iv[1]);
    else merged.push([iv[0], iv[1]]);
  }
  return merged;
}

export function estimateActiveMs(entries: HistoryEntry[], idleMs: number, tailMs: number): number {
  let total = 0;
  for (const [start, end] of mergedIntervals(entries, idleMs, tailMs)) total += end - start;
  return total;
}

/** Estimated active ms per local day ('YYYY-MM-DD'); intervals are cut at local midnight. */
export function estimateDayMs(
  entries: HistoryEntry[],
  idleMs: number,
  tailMs: number,
  tz: string,
): Record<string, number> {
  const byDay: Record<string, number> = {};
  for (const [start, end] of mergedIntervals(entries, idleMs, tailMs)) {
    let cursor = start;
    while (cursor < end) {
      const date = localParts(cursor, tz).date;
      const next = Math.min(end, localMidnight(addDays(date, 1), tz));
      byDay[date] = (byDay[date] ?? 0) + (next - cursor);
      cursor = next;
    }
  }
  const sorted: Record<string, number> = {};
  for (const date of Object.keys(byDay).sort()) {
    if (byDay[date] > 0) sorted[date] = byDay[date];
  }
  return sorted;
}

export function calibrateTailMs(
  entries: HistoryEntry[],
  exactByDay: Record<string, number>,
  idleMs: number,
  tz: string,
): { tailMs: number; days: number } {
  const promptDays = new Set<string>();
  for (const e of entries) promptDays.add(localParts(e.ts, tz).date);
  const compared = Object.keys(exactByDay).filter(
    (d) => promptDays.has(d) && Number.isFinite(exactByDay[d]),
  );
  const days = compared.length;
  if (days < MIN_CALIBRATION_DAYS) return { tailMs: DEFAULT_TAIL_MS, days };

  let bestTail = DEFAULT_TAIL_MS;
  let bestError = Infinity;
  for (let tail = 0; tail <= MAX_CALIBRATION_TAIL_MS; tail += CALIBRATION_STEP_MS) {
    const estimate = estimateDayMs(entries, idleMs, tail, tz);
    let error = 0;
    for (const d of compared) error += Math.abs((estimate[d] ?? 0) - exactByDay[d]);
    if (error < bestError) {
      bestError = error;
      bestTail = tail;
    }
  }
  return { tailMs: bestTail, days };
}
