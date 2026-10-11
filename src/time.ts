/**
 * What: timezone helpers built only on Intl (no date library).
 * Why: hours, weekdays, streaks and --month must follow the user's local time
 * (spec §7 stat 8), including odd offsets (Auckland +13) and DST days.
 * Day keys are plain 'YYYY-MM-DD' strings so they sort and compare as text.
 */
import { DAY_MS } from './constants';

export const WEEKDAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export interface LocalParts {
  date: string;
  hour: number;
  weekday: number;
}
interface WallClock {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  weekday: number;
}

// Building an Intl.DateTimeFormat costs ~50 µs and we call this once per event,
// so we keep one formatter per timezone.
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(tz: string): Intl.DateTimeFormat {
  let f = formatters.get(tz);
  if (!f) {
    // 'en-US' + hourCycle 'h23': stable part values whatever the system locale; midnight is 00, not 24.
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      weekday: 'short',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatters.set(tz, f);
  }
  return f;
}

function wallClock(ms: number, tz: string): WallClock {
  const out: WallClock = { year: 0, month: 0, day: 0, hour: 0, minute: 0, second: 0, weekday: 0 };
  for (const part of formatterFor(tz).formatToParts(new Date(ms))) {
    if (part.type === 'weekday') out.weekday = WEEKDAY_NAMES.indexOf(part.value);
    else if (part.type in out) out[part.type as keyof WallClock] = Number(part.value);
  }
  return out;
}

const pad2 = (n: number) => String(n).padStart(2, '0');
const dateKey = (y: number, m: number, d: number) =>
  `${String(y).padStart(4, '0')}-${pad2(m)}-${pad2(d)}`;

function utcOfDate(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

export function localParts(ms: number, tz: string): LocalParts {
  const w = wallClock(ms, tz);
  return { date: dateKey(w.year, w.month, w.day), hour: w.hour, weekday: w.weekday };
}

/** Offset of tz from UTC at instant ms, in ms (e.g. +2 h for Rome in summer). */
function offsetMs(ms: number, tz: string): number {
  const w = wallClock(ms, tz);
  const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second);
  // Intl has second resolution, so drop the milliseconds of ms before comparing.
  return asUtc - Math.floor(ms / 1000) * 1000;
}

/**
 * Epoch ms of the first instant of `date` in `tz` (00:00 local, or the DST
 * transition instant when 00:00 is skipped, e.g. America/Santiago, Atlantic/Azores).
 */
export function localMidnight(date: string, tz: string): number {
  const guess = utcOfDate(date);
  // Offsets one day before and after bracket any DST change around this midnight.
  const candidates = [guess - offsetMs(guess - DAY_MS, tz), guess - offsetMs(guess + DAY_MS, tz)];
  const exact = candidates.filter((t) => {
    const p = localParts(t, tz);
    return p.date === date && p.hour === 0;
  });
  // Repeated midnight (DST end at 01:00 -> 00:00): the earliest 00:00 starts the day.
  // Skipped midnight: no candidate is 00:00; the later one is the transition instant.
  return exact.length > 0 ? Math.min(...exact) : Math.max(...candidates);
}

export function addDays(date: string, n: number): string {
  const t = new Date(utcOfDate(date) + n * DAY_MS);
  return dateKey(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

export function daysBetween(a: string, b: string): number {
  return Math.round((utcOfDate(b) - utcOfDate(a)) / DAY_MS);
}

export function weekdayOfDate(date: string): number {
  return (new Date(utcOfDate(date)).getUTCDay() + 6) % 7; // JS Sunday=0 -> our Monday=0
}

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function systemTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
}
