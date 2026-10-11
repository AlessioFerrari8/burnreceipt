/**
 * What: number, money, duration and width formatting shared by receipt, terminal and persona.
 * Why: "11.7M" and "70h 36m" must look the same everywhere, and the image must
 * not change with the system locale, so everything is fixed to en-US.
 * Non-finite inputs print as zero: no NaN/Infinity ever reaches a card.
 */

const SCALES: [number, string][] = [
  [1e9, 'B'],
  [1e6, 'M'],
  [1e3, 'k'],
];
const USD = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const MINUTE_MS = 60_000;

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0m';
  const totalMin = Math.round(ms / MINUTE_MS);
  if (totalMin < 1) return '<1m';
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return h === 0 ? `${m}m` : `${h}h ${String(m).padStart(2, '0')}m`;
}

/** 3 significant digits with k/M/B suffix; String(number) is locale-independent. */
export function formatCount(n: number): string {
  if (!Number.isFinite(n)) return '0';
  // Round first so 999.6 becomes "1k", not "1000".
  const rounded = Math.round(n);
  const abs = Math.abs(rounded);
  if (abs < 1000) return String(rounded);
  let i = SCALES.findIndex(([scale]) => abs >= scale);
  let v = Number((rounded / SCALES[i][0]).toPrecision(3));
  // 999_999 would round to "1000k": move up one unit instead.
  if (Math.abs(v) >= 1000 && i > 0) {
    i -= 1;
    v = Number((rounded / SCALES[i][0]).toPrecision(3));
  }
  return `${v}${SCALES[i][1]}`;
}

export function formatUsd(n: number): string {
  // Round to cents first so -0 and -0.001 print "$0.00", not "-$0.00".
  const cents = Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
  return USD.format(cents || 0);
}

export function formatPct(x: number): string {
  return `${Math.round((Number.isFinite(x) ? x : 0) * 100)}%`;
}

export function formatRatio(x: number): string {
  return `${(Number.isFinite(x) ? x : 0).toFixed(1)}x`;
}

/**
 * Cut to `max` characters, marking the cut with an ellipsis (U+2026 is in the bundled Latin fonts).
 * Counts code points, so an emoji is never split into a lone surrogate.
 */
export function truncate(s: string, max: number): string {
  if (!(max >= 1)) return ''; // also catches NaN
  const chars = Array.from(s);
  if (chars.length <= max) return s;
  return `${chars.slice(0, Math.floor(max) - 1).join('')}…`;
}
