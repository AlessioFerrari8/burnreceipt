/**
 * What: picks the yearly title from a few fixed rules on prompt history, first match wins.
 * Why: the yearly wrapped needs its own title (the monthly one is built on transcript time,
 * which a year does not have). Thresholds are chosen by eye, kept here, commented, so they
 * are easy to tune.
 */
import { NIGHT_END_HOUR } from './constants';
import { formatPct } from './format';
import type { YearStats } from './types';

const NIGHT_SHARE = 0.25; // rule 1: >= 25% of prompts between 00:00 and 04:59
const WEEKEND_SHARE = 0.4; // rule 2: >= 40% of prompts on Saturday/Sunday
const STREAK_DAYS = 30; // rule 3: a streak of at least 30 days in a row
const POLYGLOT_PROJECTS = 15; // rule 4: at least 15 distinct projects
const DAILY_DRIVER_DAYS = 200; // rule 5: at least 200 active days

const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0);

export function pickYearPersona(y: Omit<YearStats, 'persona'>): { title: string; reason: string } {
  const share = (n: number) => (y.prompts > 0 ? n / y.prompts : 0);
  const night = share(sum(y.hourPrompts.slice(0, NIGHT_END_HOUR)));
  if (night >= NIGHT_SHARE) {
    return {
      title: 'Night Owl',
      reason: `${formatPct(night)} of your prompts were typed between midnight and 5am`,
    };
  }
  const weekend = share((y.weekdayPrompts[5] ?? 0) + (y.weekdayPrompts[6] ?? 0));
  if (weekend >= WEEKEND_SHARE) {
    return {
      title: 'Weekend Warrior',
      reason: `${formatPct(weekend)} of your prompts were typed on weekends`,
    };
  }
  if (y.longestStreak >= STREAK_DAYS) {
    return {
      title: 'Streak Machine',
      reason: `${y.longestStreak} days in a row with the agent`,
    };
  }
  if (y.projects.count >= POLYGLOT_PROJECTS) {
    return {
      title: 'Polyglot Builder',
      reason: `${y.projects.count} projects in ${y.year}`,
    };
  }
  if (y.activeDays >= DAILY_DRIVER_DAYS) {
    return {
      title: 'Daily Driver',
      reason: `Active on ${y.activeDays} days in ${y.year}`,
    };
  }
  return {
    title: 'Steady Shipper',
    reason: `${y.prompts} prompts on ${y.activeDays} days, no extremes: a steady year`,
  };
}
