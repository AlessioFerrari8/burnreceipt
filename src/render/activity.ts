/**
 * What: the activity card: a GitHub-style heatmap of active days, a 24-bar hour
 * histogram and the longest streak (spec §8.5).
 * Why: the receipt answers "how much"; this card answers "when". heatmapRows()
 * is pure so the calendar math is tested without rendering.
 */
import { APP_NAME, NPX_COMMAND } from '../constants';
import { formatDuration } from '../format';
import { addDays, WEEKDAY_NAMES, weekdayOfDate } from '../time';
import type { Wrapped } from '../types';
import { h, type SatoriNode } from './h';
import {
  BACKGROUND,
  BAR_GRADIENT,
  COLORS,
  FONTS,
  HEAT_COLORS,
  HERO_GRADIENT,
  PEAK_GRADIENT,
  SHADOW,
  SIZE,
} from './theme';

export interface HeatCell {
  date: string | null;
  level: number;
}

// Half a year of weeks: beyond that the cells get too small to read (--all on old data).
export const MAX_WEEKS = 26;
// Pixel budget measured against the 1350 px card: title ~105, hero ~130, two glass cards, footer.
const HEAT_HEIGHT = 260; // px available for the grid
const BAR_MAX = 140; // px of the tallest hour bar
// Inner width of a glass card: 1080 - 2 x 64 card padding - 2 x 40 glass padding - 2 x 2 border = 868, minus margin.
const HEAT_WIDTH = 860;
// Up to 8 weeks (two months) one row per week reads like a calendar; beyond that, switch to columns.
const LONG_WEEKS = 8;

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

export function heatmapRows(
  startDay: string,
  endDay: string,
  dayMs: Record<string, number>,
): HeatCell[][] {
  let max = 0;
  for (const v of Object.values(dayMs)) max = Math.max(max, v);
  const rows: HeatCell[][] = [];
  // Weeks start on Monday, like the rest of the app (weekday 0 = Monday).
  for (
    let week = addDays(startDay, -weekdayOfDate(startDay));
    week <= endDay;
    week = addDays(week, 7)
  ) {
    const row: HeatCell[] = [];
    for (let i = 0; i < 7; i++) {
      const date = addDays(week, i);
      if (date < startDay || date > endDay) {
        row.push({ date: null, level: 0 });
        continue;
      }
      const v = dayMs[date] ?? 0;
      // 4 levels relative to the busiest day; any activity is at least level 1.
      row.push({ date, level: v > 0 && max > 0 ? Math.max(1, Math.ceil((v / max) * 4)) : 0 });
    }
    rows.push(row);
  }
  return rows;
}

function glassCard(title: string, ...children: SatoriNode[]): SatoriNode {
  return h(
    'div',
    {
      flexDirection: 'column',
      width: '100%',
      boxSizing: 'border-box',
      padding: 40,
      borderRadius: 40,
      background: COLORS.glass,
      border: `2px solid ${COLORS.glassBorder}`,
      boxShadow: SHADOW,
    },
    h(
      'div',
      {
        fontFamily: FONTS.display,
        fontWeight: 700,
        fontSize: 30,
        color: COLORS.textOnDark,
        marginBottom: 24,
      },
      title,
    ),
    ...children,
  );
}

function heatCell(c: HeatCell, cell: number): SatoriNode {
  return h('div', {
    width: cell,
    height: cell,
    borderRadius: Math.min(12, cell / 4),
    backgroundColor: c.date === null ? 'transparent' : HEAT_COLORS[c.level],
  });
}

function heatmap(w: Wrapped): SatoriNode {
  const rows = heatmapRows(w.period.startDay, w.period.endDay, w.rhythm.dayMs).slice(-MAX_WEEKS);
  if (rows.length > LONG_WEEKS) return heatmapLong(rows);
  const gap = 10;
  const cell = Math.min(
    64,
    Math.floor((HEAT_HEIGHT - (rows.length - 1) * gap) / Math.max(rows.length, 1)),
  );
  const header = h(
    'div',
    { gap, marginBottom: 8 },
    WEEKDAY_NAMES.map((d) =>
      h(
        'div',
        { width: cell, justifyContent: 'center', fontSize: 18, color: COLORS.mutedOnDark },
        d.slice(0, 1),
      ),
    ),
  );
  const grid = rows.map((row) =>
    h(
      'div',
      { gap, marginBottom: gap },
      row.map((c) => heatCell(c, cell)),
    ),
  );
  return h(
    'div',
    { flexDirection: 'column', alignItems: 'center', width: '100%' },
    header,
    ...grid,
  );
}

// Long periods (--all): one week per row would make a thin, tall strip of 6 px cells, so the
// grid is drawn GitHub-style instead: 7 weekday rows, one column per week, oldest week on the left.
function heatmapLong(rows: HeatCell[][]): SatoriNode {
  const gap = 4;
  const label = 28; // px for the weekday letter column (18 px mono letter + margin)
  const cell = Math.min(
    Math.floor((HEAT_HEIGHT - 6 * gap) / 7),
    Math.floor((HEAT_WIDTH - label - (rows.length - 1) * gap) / rows.length),
  );
  const lines = WEEKDAY_NAMES.map((d, day) =>
    h(
      'div',
      { gap, marginBottom: gap, alignItems: 'center' },
      h('div', { width: label - gap, fontSize: 18, color: COLORS.mutedOnDark }, d.slice(0, 1)),
      rows.map((week) => heatCell(week[day], cell)),
    ),
  );
  return h('div', { flexDirection: 'column', alignItems: 'center', width: '100%' }, ...lines);
}

function hours(w: Wrapped): SatoriNode[] {
  const max = Math.max(1, ...w.rhythm.hourMs);
  const bars = w.rhythm.hourMs.map((v, hour) =>
    h('div', {
      width: 28,
      height: Math.max(4, Math.round((v / max) * BAR_MAX)),
      borderRadius: 6,
      backgroundImage: hour === w.rhythm.busiestHour && v > 0 ? PEAK_GRADIENT : BAR_GRADIENT,
    }),
  );
  const axis = ['0', '6', '12', '18', '23'].map((label) =>
    h('div', { fontSize: 18, color: COLORS.mutedOnDark }, label),
  );
  const hh = String(w.rhythm.busiestHour).padStart(2, '0');
  return [
    h(
      'div',
      { height: BAR_MAX, alignItems: 'flex-end', justifyContent: 'space-between', width: '100%' },
      bars,
    ),
    h('div', { justifyContent: 'space-between', width: '100%', marginTop: 8 }, axis),
    h(
      'div',
      { marginTop: 20, fontSize: 24, color: COLORS.mutedOnDark },
      // A zero month has busiestHour 0 by default: "Busiest: Mon 00:00" would be invented.
      w.rhythm.hourMs.some((v) => v > 0)
        ? `Busiest: ${w.rhythm.busiestDay} ${hh}:00 · ${plural(w.rhythm.lateNightSessions, 'session')} after midnight`
        : 'No active hours in this period',
    ),
  ];
}

export function activityCard(w: Wrapped): SatoriNode {
  const { width, height } = SIZE.activity;
  return h(
    'div',
    {
      width,
      height,
      boxSizing: 'border-box',
      padding: '56px 64px',
      flexDirection: 'column',
      justifyContent: 'space-between',
      backgroundImage: BACKGROUND,
      color: COLORS.textOnDark,
      fontFamily: FONTS.mono,
    },
    h(
      'div',
      { flexDirection: 'column' },
      h(
        'div',
        { fontSize: 26, color: '#A78BFA', letterSpacing: 4 },
        `${w.period.label}${w.app.demo ? ' · DEMO DATA' : ''}`,
      ),
      h(
        'div',
        { fontFamily: FONTS.display, fontWeight: 700, fontSize: 52, marginTop: 12 },
        'Your month, by the hour',
      ),
    ),
    h(
      'div',
      { alignItems: 'flex-end', justifyContent: 'space-between' },
      h(
        'div',
        {
          fontFamily: FONTS.display,
          fontWeight: 700,
          fontSize: 110,
          lineHeight: 1,
          color: COLORS.accentFrom,
          backgroundImage: HERO_GRADIENT,
          backgroundClip: 'text',
          WebkitBackgroundClip: 'text',
          WebkitTextFillColor: 'transparent',
        },
        `${w.rhythm.longestStreak}-day streak`,
      ),
    ),
    h(
      'div',
      { fontSize: 26, color: COLORS.mutedOnDark },
      `${plural(w.rhythm.activeDays, 'active day')} · ${formatDuration(w.activeMs)} active (approx.)`,
    ),
    glassCard('Active days', heatmap(w)),
    glassCard('Hour of day', ...hours(w)),
    h(
      'div',
      {
        justifyContent: 'space-between',
        alignItems: 'center',
        fontSize: 28,
        color: COLORS.mutedOnDark,
      },
      h(
        'div',
        { fontFamily: FONTS.display, fontWeight: 700, fontSize: 40, color: COLORS.textOnDark },
        APP_NAME,
      ),
      h('div', {}, NPX_COMMAND),
    ),
  );
}
