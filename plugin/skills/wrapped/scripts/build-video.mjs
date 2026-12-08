/**
 * What: turns story.json + stats.json into a HyperFrames project ready for `hyperframes render`.
 * As a script: `node build-video.mjs <story.json> <stats.json> <outDir> [--audio <file>]`, which
 * prints one JSON line `{"dir": "...", "durationS": N}`.
 * Why: the agent writes only words; every number on screen is formatted here from stats, hidden
 * project names become aliases before anything is resolved, and all text is escaped at build time
 * because a HyperFrames scene may not fetch data at render time (spec §5, §8).
 * Zero dependencies and no network: only node: builtins, runs on Node 20+.
 */
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  lookup,
  MONTH_SCENES,
  PLACEHOLDER,
  printable,
  validateStory,
  YEAR_SCENES,
} from './validate-story.mjs';

const SKILL_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TEMPLATE_DIR = join(SKILL_DIR, 'template');
const MARKER = '.burnreceipt-video';
const WIDTH = 1080;
const HEIGHT = 1920;
const AUDIO_EXTENSIONS = ['.mp3', '.m4a', '.aac', '.wav', '.ogg', '.opus', '.flac'];
// Loaded the way `hyperframes init` 0.10.20 loads it; the render fetches it once from the CDN.
const GSAP_URL = 'https://cdn.jsdelivr.net/npm/gsap@3.15.0/dist/gsap.min.js';

export const SCENE_SECONDS = {
  intro: 3,
  hours: 4,
  map: 4,
  project: 5,
  top3: 4,
  wildest: 4,
  habits: 4,
  models: 4,
  persona: 4,
  note: 4,
  receipt: 5,
};
export const SCENE_SECONDS_MONTH = {
  intro: 2,
  hours: 3,
  map: 3,
  project: 4,
  habits: 3,
  persona: 3,
  receipt: 5,
};

/** Ground of each scene, by register: flex on solid palette colors, ironic dark, serious paper. */
const SCENE_STYLE = {
  intro: { register: 'flex', ground: '#2E1054' },
  hours: { register: 'flex', ground: '#67E8F9' },
  map: { register: 'flex', ground: '#0D0B1A' },
  project: { register: 'serious', ground: '#F4F1E8' },
  top3: { register: 'serious', ground: '#F4F1E8' },
  wildest: { register: 'ironic', ground: '#17161A' },
  habits: { register: 'ironic', ground: '#E11D48' },
  models: { register: 'flex', ground: '#F0ABFC' },
  persona: { register: 'ironic', ground: '#17161A' },
  note: { register: 'serious', ground: '#F4F1E8' },
  receipt: { register: 'serious', ground: '#0D0B1A' },
};

/** The only fixed words in the video; everything else is the agent's (spec §5.2). */
const LABELS = {
  en: {
    estimate: 'estimate',
    dataSince: 'data from {date}',
    apiEquivalent: 'API-equivalent',
    hours: 'hours',
    activeDays: 'active days',
    streak: 'longest streak',
    prompts: 'prompts',
    sessions: 'sessions',
    toolCalls: 'tool calls',
    projects: 'projects',
    tokens: 'tokens',
    exact: 'exact',
    longestSession: 'longest session',
    busiestDay: 'busiest day',
    perActiveDay: 'per active day',
    ofTheHours: 'of the hours',
    future: 'still to come',
    favouriteHour: 'favourite hour',
    historyOnly: '{range}: prompts only',
    countedIn: 'counted {range}',
    historyLegend: 'prompts only, from history',
    historyPrompts: 'prompts (history only)',
    counters: {
      absolutelyRight: '“you’re absolutely right”',
      continue: '“continue”',
      thanks: '“thanks”',
      please: '“please”',
      interrupt: 'interruptions',
      yes: '“yes”',
    },
  },
  it: {
    estimate: 'stima',
    dataSince: 'dati dal {date}',
    /** "dall’1", "dall’8", "dall’11": the article elides before a vowel sound. */
    dataSinceElided: 'dati dall’{date}',
    apiEquivalent: 'equivalente API',
    hours: 'ore',
    activeDays: 'giorni attivi',
    streak: 'streak più lunga',
    prompts: 'prompt',
    sessions: 'sessioni',
    toolCalls: 'tool call',
    projects: 'progetti',
    tokens: 'token',
    exact: 'esatte',
    longestSession: 'sessione più lunga',
    busiestDay: 'giorno più pieno',
    perActiveDay: 'per giorno attivo',
    ofTheHours: 'delle ore',
    future: 'ancora da venire',
    favouriteHour: 'ora preferita',
    historyOnly: '{range}: solo prompt',
    countedIn: 'contati {range}',
    historyLegend: 'solo prompt, dalla history',
    historyPrompts: 'prompt (solo history)',
    // The counters match English words only (src/vocab.ts): the quotes stay as counted.
    counters: {
      absolutelyRight: '“you’re absolutely right”',
      continue: '“continue”',
      thanks: '“thanks”',
      please: '“please”',
      interrupt: 'interruzioni',
      yes: '“yes”',
    },
  },
};

/** The habit counters the habits scene shows, funniest first, at most COUNTERS_SHOWN. */
const COUNTER_ORDER = ['absolutelyRight', 'continue', 'thanks', 'please', 'interrupt', 'yes'];
const COUNTERS_SHOWN = 4;

const FONT_FACES = [
  ['JetBrains Mono', 400, 'JetBrainsMono-400.woff'],
  ['JetBrains Mono', 700, 'JetBrainsMono-700.woff'],
  ['Space Grotesk', 700, 'SpaceGrotesk-700.woff'],
]
  .map(
    ([family, weight, file]) =>
      `@font-face { font-family: "${family}"; font-weight: ${weight}; font-style: normal; font-display: block; src: url("assets/fonts/${file}") format("woff"); }`,
  )
  .join('\n');

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const RANGE = /^(\d{4}-\d{2}-\d{2}) \.\. (\d{4}-\d{2}-\d{2})$/;
const HOUR_MS = 3_600_000;
const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const nbsp = (s) => s.replace(/\s/g, '\u00a0');

/** A supported Intl locale for the tag, never the machine's own: unknown tags fall back to en. */
export function resolveLocale(lang) {
  try {
    return Intl.NumberFormat.supportedLocalesOf([lang])[0] ?? 'en';
  } catch {
    return 'en';
  }
}

function labelsFor(locale) {
  return LABELS[locale.split('-')[0].toLowerCase()] ?? LABELS.en;
}

function number(n, locale, opts = {}) {
  return new Intl.NumberFormat(locale, { useGrouping: 'always', ...opts }).format(n);
}

/** Hours: whole above 10, one decimal below, so "≈ 412 h" and "≈ 3,3 h". */
function hoursText(h, locale) {
  const digits = Math.abs(h) >= 10 ? 0 : 1;
  return number(h, locale, { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

function utcDay(day) {
  const [, y, m, d] = DAY.exec(day);
  return Date.UTC(Number(y), Number(m) - 1, Number(d));
}

function formatDay(day, locale) {
  return new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).format(utcDay(day));
}

function formatPrintable(path, value, locale) {
  // An array element such as rhythm.hourMs.10 takes its unit from the array's key.
  const last = path.split('.').findLast((seg) => !/^\d+$/.test(seg)) ?? '';
  if (isObject(value)) {
    return nbsp(`≈ ${hoursText(value.value, locale)} h`);
  }
  if (typeof value === 'string') {
    if (DAY.test(value)) return nbsp(formatDay(value, locale));
    const range = RANGE.exec(value);
    if (range) {
      const f = new Intl.DateTimeFormat(locale, {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone: 'UTC',
      });
      return nbsp(f.formatRange(utcDay(range[1]), utcDay(range[2])));
    }
    return value;
  }
  if (last === 'year') return String(value);
  // The two parts of year.activeHours are hours, not counts: the estimated one keeps its "≈".
  if (last === 'exactPart') return nbsp(`${hoursText(value, locale)} h`);
  if (last === 'estimatedPart') return nbsp(`≈ ${hoursText(value, locale)} h`);
  if (last.endsWith('Ms')) {
    if (Math.abs(value) < HOUR_MS) {
      return nbsp(`${number(Math.round(value / 60_000), locale)} min`);
    }
    return nbsp(`${hoursText(value / HOUR_MS, locale)} h`);
  }
  if (last.endsWith('Usd')) {
    const digits = Math.abs(value) >= 100 ? 0 : 2;
    return nbsp(
      number(value, locale, {
        style: 'currency',
        currency: 'USD',
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
      }),
    );
  }
  if (last === 'tokens' || path.startsWith('tokens.')) {
    return nbsp(number(value, locale, { notation: 'compact', maximumFractionDigits: 1 }));
  }
  if (last === 'share' || last === 'errorRate') {
    return nbsp(number(value, locale, { style: 'percent', maximumFractionDigits: 0 }));
  }
  if (last === 'busiestHour') {
    const f = new Intl.DateTimeFormat(locale, {
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'UTC',
    });
    return nbsp(f.format(Date.UTC(2000, 0, 1, value)));
  }
  return nbsp(number(value, locale, { maximumFractionDigits: Math.abs(value) >= 100 ? 0 : 1 }));
}

/**
 * The text a {{path}} placeholder becomes in the video, with the semantics of the validator.
 * @param {string} path
 * @param {object} stats
 * @param {string} lang
 */
export function formatValue(path, stats, lang) {
  const value = lookup(stats, path);
  if (!printable(value)) throw new Error(`{{${path}}} has no printable value in stats.json`);
  return formatPrintable(path, value, resolveLocale(lang));
}

function fill(text, stats, locale) {
  return text.replace(PLACEHOLDER, (_whole, path) => formatValue(path, stats, locale));
}

const HTML_ESCAPES = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
  '\u2028': '&#8232;',
  '\u2029': '&#8233;',
};
const escapeHtml = (s) => s.replace(/[&<>"'\u2028\u2029]/g, (c) => HTML_ESCAPES[c]);

/** JSON safe inside <script type="application/json">: nothing in it can close the tag. */
function scriptJson(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

// --- hidden projects --------------------------------------------------------------------------

function projectAlias(index) {
  return index < 26 ? `Project ${String.fromCharCode(65 + index)}` : `Project ${index + 1}`;
}

function topProjects(stats, period) {
  const top = period === 'year' ? stats.year?.projects?.top : stats.projects?.top;
  return Array.isArray(top) ? top : [];
}

/**
 * Alias per hidden name, lettered by ranking like the CLI (src/aggregate.ts). An alias that
 * matches a visible name, or one already given, moves to the next free letter.
 */
function aliasesFor(stats, period, hidden) {
  const names = topProjects(stats, period).map((p) => (isObject(p) ? p.name : undefined));
  const taken = new Set(names.filter((n) => typeof n === 'string' && !hidden.includes(n)));
  const aliases = new Map();
  for (const name of hidden) {
    let i = Math.max(0, names.indexOf(name));
    while (taken.has(projectAlias(i))) i++;
    const alias = projectAlias(i);
    taken.add(alias);
    aliases.set(name, alias);
  }
  return aliases;
}

/** Deep copy of stats where every string value equal to a hidden name becomes its alias. */
function aliasStats(stats, period, hidden) {
  const aliases = aliasesFor(stats, period, hidden);
  const copy = structuredClone(stats);
  if (aliases.size === 0) return copy;
  const rename = (s) => (aliases.has(s) ? aliases.get(s) : s);
  const walk = (node) => {
    for (const key of Object.keys(node)) {
      const v = node[key];
      if (typeof v === 'string') node[key] = rename(v);
      else if (typeof v === 'object' && v !== null) walk(v);
    }
  };
  walk(copy);
  return copy;
}

// --- scene data -------------------------------------------------------------------------------

function addDays(day, n) {
  return new Date(utcDay(day) + n * 86_400_000).toISOString().slice(0, 10);
}

/** Monday = 0, like the rest of the app. */
function weekday(day) {
  return (new Date(utcDay(day)).getUTCDay() + 6) % 7;
}

/** Week rows (Monday first) of heat levels 0-4, or -1 outside the period. */
function heatWeeks(startDay, endDay, amountOf) {
  let max = 0;
  for (let d = startDay; d <= endDay; d = addDays(d, 1)) max = Math.max(max, amountOf(d) ?? 0);
  const weeks = [];
  for (let w = addDays(startDay, -weekday(startDay)); w <= endDay; w = addDays(w, 7)) {
    const row = [];
    for (let i = 0; i < 7; i++) {
      const day = addDays(w, i);
      const v = amountOf(day);
      if (day < startDay || day > endDay) row.push({ level: -1 });
      else if (v === null)
        row.push({ level: 0, partial: true, day: Number(day.slice(8)), date: day });
      else {
        row.push({
          level: heatLevel(v, max),
          day: Number(day.slice(8)),
          date: day,
        });
      }
    }
    weeks.push({ first: w, days: row });
  }
  return weeks;
}

/** Heat level 0-4 of an amount against the period's maximum. */
function heatLevel(v, max) {
  return v > 0 && max > 0 ? Math.max(1, Math.ceil((v / max) * 4)) : 0;
}

/**
 * The year as twelve months of heat levels, each with its label and the weekday of its 1st
 * (Monday = 0). Days after `endDay` have not happened yet: level -2, never an inactive 0.
 */
function yearMonths(year, endDay, amountOf, locale) {
  const jan1 = `${year}-01-01`;
  const dec31 = `${year}-12-31`;
  const end = DAY.test(endDay ?? '') && endDay >= jan1 && endDay < dec31 ? endDay : dec31;
  let max = 0;
  for (let d = jan1; d <= end; d = addDays(d, 1)) max = Math.max(max, amountOf(d));
  const months = [];
  for (let m = 1; m <= 12; m++) {
    const first = `${year}-${String(m).padStart(2, '0')}-01`;
    const days = [];
    for (let d = first; d.slice(0, 7) === first.slice(0, 7); d = addDays(d, 1)) {
      days.push(d > end ? -2 : heatLevel(amountOf(d), max));
    }
    months.push({ label: monthShort(first, locale), lead: weekday(first), days });
  }
  return { months, future: end < dec31 };
}

/** "8–12 Nov: prompts only" when a month counts deleted days from history.jsonl, else null. */
function historyNote(stats, locale, labels) {
  const days = stats.prompts?.fromHistoryDays;
  if (!finite(stats.prompts?.fromHistory) || stats.prompts.fromHistory <= 0) return null;
  if (!isObject(days) || !DAY.test(days.from ?? '') || !DAY.test(days.to ?? '')) return null;
  const range = new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).formatRange(utcDay(days.from), utcDay(days.to));
  return labels.historyOnly.replace('{range}', nbsp(range));
}

function monthShort(day, locale) {
  return new Intl.DateTimeFormat(locale, { month: 'short', timeZone: 'UTC' }).format(utcDay(day));
}

/** Number shown as a count-up: the browser formats the frames between, the last is `final`. */
function countUp(value, final, locale, estimated) {
  const hours = value / HOUR_MS;
  if (!estimated && hours < 1) {
    return {
      to: Math.round(value / 60_000),
      digits: 0,
      prefix: '',
      suffix: '\u00a0min',
      final,
      locale,
    };
  }
  const h = estimated ? value : hours;
  return {
    to: h,
    digits: Math.abs(h) >= 10 ? 0 : 1,
    prefix: estimated ? '≈\u00a0' : '',
    suffix: '\u00a0h',
    final,
    locale,
  };
}

function fmt(stats, path, locale) {
  return printable(lookup(stats, path)) ? formatValue(path, stats, locale) : null;
}

function sumTokens(stats, period) {
  if (period === 'year') {
    const list = stats.year.modelTokens;
    return Array.isArray(list) && list.length > 0
      ? list.reduce((a, m) => a + (finite(m.tokens) ? m.tokens : 0), 0)
      : null;
  }
  const t = stats.tokens;
  if (!isObject(t)) return null;
  const values = ['input', 'output', 'cacheWrite', 'cacheRead'].map((k) => t[k]).filter(finite);
  return values.length > 0 ? values.reduce((a, b) => a + b, 0) : null;
}

/** The first day a source covers, from a year.coverage range. */
function fromDay(range) {
  return isObject(range) && typeof range.from === 'string' && DAY.test(range.from)
    ? range.from
    : null;
}

/** The first day the intro and the receipt give: the oldest source, never before 1 January. */
function startDay(stats) {
  const c = isObject(stats.year?.coverage) ? stats.year.coverage : {};
  const days = [c.history, c.statsCache, c.transcripts]
    .map(fromDay)
    .filter((d) => d !== null)
    .sort();
  const jan1 = `${stats.year.year}-01-01`;
  return days.length > 0 && days[0] > jan1 ? days[0] : jan1;
}

function sinceLabel(day, locale, labels) {
  const elide = labels.dataSinceElided && [1, 8, 11].includes(Number(day.slice(8, 10)));
  const template = elide ? labels.dataSinceElided : labels.dataSince;
  return template.replace('{date}', nbsp(formatDay(day, locale)));
}

/** First day of data when it falls after 1 January: the year is only partly covered. */
function dataSince(stats, locale, labels) {
  const day = startDay(stats);
  return day > `${stats.year.year}-01-01` ? sinceLabel(day, locale, labels) : null;
}

/**
 * First day of the stats cache when it starts after the day the intro gives: the tokens and the
 * exact cost cover only the cache, so they must not read as the whole period (spec §4).
 */
function cacheSince(stats, locale, labels) {
  const day = fromDay(stats.year?.coverage?.statsCache);
  return day !== null && day > startDay(stats) ? sinceLabel(day, locale, labels) : null;
}

function receiptRows(stats, period, locale, labels) {
  const y = period === 'year';
  const row = (label, value) => (value === null ? null : { label, value });
  const hours = y
    ? row(`${labels.hours} (${labels.estimate})`, fmt(stats, 'year.activeHours', locale))
    : row(labels.hours, fmt(stats, 'activeMs', locale));
  const tokens = sumTokens(stats, period);
  const fromHistory =
    !y && historyNote(stats, locale, labels) !== null
      ? row(labels.historyPrompts, fmt(stats, 'prompts.fromHistory', locale))
      : null;
  return [
    hours,
    row(labels.activeDays, fmt(stats, y ? 'year.activeDays' : 'rhythm.activeDays', locale)),
    row(labels.streak, fmt(stats, y ? 'year.longestStreak' : 'rhythm.longestStreak', locale)),
    row(labels.prompts, fmt(stats, y ? 'year.prompts' : 'prompts.count', locale)),
    fromHistory,
    row(labels.sessions, fmt(stats, y ? 'year.sessions' : 'sessions.count', locale)),
    row(labels.toolCalls, fmt(stats, y ? 'year.toolCalls' : 'tools.total', locale)),
    row(labels.projects, fmt(stats, y ? 'year.projects.count' : 'projects.count', locale)),
    row(labels.tokens, tokens === null ? null : formatValue('tokens', { tokens }, locale)),
  ].filter((r) => r !== null);
}

/** Habit counters above zero in COUNTER_ORDER, labelled with the counted words. */
function countedIn(range, labels) {
  return range === null ? null : labels.countedIn.replace('{range}', range);
}

function counterRows(stats, locale, labels) {
  const c = isObject(stats.counters) ? stats.counters : {};
  return COUNTER_ORDER.filter((k) => finite(c[k]) && c[k] > 0)
    .slice(0, COUNTERS_SHOWN)
    .map((k) => ({ label: labels.counters[k], value: number(c[k], locale) }));
}

/** The month's top project as a share of all active time, or null without both numbers. */
function hoursShare(stats, top, locale, labels) {
  if (!finite(top.activeMs) || !finite(stats.activeMs) || stats.activeMs <= 0) return null;
  const value = Math.min(1, top.activeMs / stats.activeMs);
  return { value, text: formatValue('share', { share: value }, locale), label: labels.ofTheHours };
}

/** Where a project's first and last day fall in its year, as fractions, and the month initials. */
function yearSpan(year, firstDay, lastDay, locale) {
  const jan1 = utcDay(`${year}-01-01`);
  const length = (utcDay(`${year + 1}-01-01`) - jan1) / 86_400_000;
  const at = (day) => (utcDay(day) - jan1) / 86_400_000;
  const narrow = new Intl.DateTimeFormat(locale, { month: 'narrow', timeZone: 'UTC' });
  return {
    span: {
      from: Math.max(0, at(firstDay)) / length,
      to: Math.min(length, at(lastDay) + 1) / length,
    },
    ticks: Array.from({ length: 12 }, (_, m) => narrow.format(Date.UTC(year, m, 1))),
  };
}

/** Barcode bar widths from a hash of the stats: decoration, the same on every build. */
function barcode(stats) {
  const hex = createHash('sha256').update(JSON.stringify(stats)).digest('hex');
  return [...hex.slice(0, 40)].map((c) => 1 + (Number.parseInt(c, 16) % 4));
}

function sceneData(id, ctx) {
  const { stats, period, locale, labels } = ctx;
  const y = period === 'year';
  switch (id) {
    case 'intro': {
      if (y) {
        return {
          hero: String(stats.year.year),
          digits: true,
          since: dataSince(stats, locale, labels),
        };
      }
      const start = stats.period?.startDay;
      const hero = DAY.test(start ?? '')
        ? new Intl.DateTimeFormat(locale, {
            month: 'long',
            year: 'numeric',
            timeZone: 'UTC',
          }).format(utcDay(start))
        : '';
      return { hero, digits: false, since: historyNote(stats, locale, labels) };
    }
    case 'hours': {
      if (y) {
        const v = stats.year.activeHours;
        const final = fmt(stats, 'year.activeHours', locale);
        const total = isObject(v) ? v.exactPart + v.estimatedPart : Number.NaN;
        const parts =
          finite(total) && total > 0
            ? {
                exact: v.exactPart / total,
                exactText: fmt(stats, 'year.activeHours.exactPart', locale),
                exactLabel: labels.exact,
                estimatedText: fmt(stats, 'year.activeHours.estimatedPart', locale),
                estimatedLabel: labels.estimate,
              }
            : null;
        return {
          count: final && countUp(v.value, final, locale, true),
          stamp: labels.estimate,
          parts,
          rows: [],
        };
      }
      const final = fmt(stats, 'activeMs', locale);
      const days = stats.rhythm?.activeDays;
      const perDay =
        finite(days) && days > 0 && finite(stats.activeMs)
          ? formatValue('perDayMs', { perDayMs: stats.activeMs / days }, locale)
          : null;
      const rows = [
        { label: labels.activeDays, value: perDay && fmt(stats, 'rhythm.activeDays', locale) },
        { label: labels.perActiveDay, value: perDay },
        { label: labels.longestSession, value: fmt(stats, 'sessions.longest.activeMs', locale) },
      ];
      return {
        count: final && countUp(stats.activeMs, final, locale, false),
        stamp: null,
        parts: null,
        rows: rows.filter((r) => r.value !== null),
      };
    }
    case 'map': {
      if (y) {
        const days = isObject(stats.year.dayPrompts) ? stats.year.dayPrompts : {};
        const { months, future } = yearMonths(
          stats.year.year,
          stats.period?.endDay,
          (d) => (finite(days[d]) ? days[d] : 0),
          locale,
        );
        return { mode: 'year', months, future: future ? labels.future : null };
      }
      const startDay = stats.period?.startDay;
      const endDay = stats.period?.endDay;
      if (!DAY.test(startDay ?? '') || !DAY.test(endDay ?? '')) {
        return { mode: 'month', weeks: [], legend: null };
      }
      const dayMs = isObject(stats.rhythm?.dayMs) ? stats.rhythm.dayMs : {};
      const partial = stats.prompts?.fromHistoryDays;
      const isPartial = (d) => isObject(partial) && d >= partial.from && d <= partial.to;
      const weeks = heatWeeks(startDay, endDay, (d) =>
        isPartial(d) && !finite(dayMs[d]) ? null : finite(dayMs[d]) ? dayMs[d] : 0,
      );
      const dayLabel = new Intl.NumberFormat(locale);
      const anyPartial = weeks.some((w) => w.days.some((d) => d.partial === true));
      return {
        mode: 'month',
        legend: anyPartial ? labels.historyLegend : null,
        weeks: weeks.map((w) =>
          w.days.map((d) => ({
            level: d.level,
            partial: d.partial === true,
            day: d.day === undefined ? '' : dayLabel.format(d.day),
            // A rolling window shows two days with the same number: the 1st names its month.
            month: d.day === 1 && d.date !== startDay ? monthShort(d.date, locale) : null,
          })),
        ),
      };
    }
    case 'project': {
      const base = y ? 'year.projects.top.0' : 'projects.top.0';
      const top = lookup(stats, base);
      if (!isObject(top) || typeof top.name !== 'string') return { name: null, rows: [] };
      const rows = y
        ? [
            { label: labels.prompts, value: fmt(stats, `${base}.prompts`, locale) },
            { label: labels.activeDays, value: fmt(stats, `${base}.activeDays`, locale) },
          ]
        : [{ label: labels.hours, value: fmt(stats, `${base}.activeMs`, locale) }];
      const range =
        y && DAY.test(top.firstDay ?? '') && DAY.test(top.lastDay ?? '')
          ? formatValue('r', { r: `${top.firstDay} .. ${top.lastDay}` }, locale)
          : null;
      return {
        name: top.name,
        nameIsTitle: ctx.title === top.name,
        rows: rows.filter((r) => r.value !== null),
        range,
        share: y ? null : hoursShare(stats, top, locale, labels),
        ...(range ? yearSpan(stats.year.year, top.firstDay, top.lastDay, locale) : { span: null }),
      };
    }
    case 'top3': {
      const top = topProjects(stats, period)
        .slice(0, 3)
        .filter((p) => isObject(p));
      const max = Math.max(1, ...top.map((p) => (finite(p.prompts) ? p.prompts : 0)));
      return {
        rows: top.map((p, i) => ({
          name: String(p.name),
          value: fmt(stats, `year.projects.top.${i}.prompts`, locale) ?? '',
          share: finite(p.prompts) ? p.prompts / max : 0,
        })),
        unit: labels.prompts,
      };
    }
    case 'wildest': {
      const s = stats.year.longestSession;
      const b = stats.year.busiestDay;
      return {
        session: isObject(s)
          ? {
              label: labels.longestSession,
              hero: fmt(stats, 'year.longestSession.durationMs', locale),
              date: fmt(stats, 'year.longestSession.date', locale),
            }
          : null,
        day: isObject(b)
          ? {
              label: labels.busiestDay,
              hero: fmt(stats, 'year.busiestDay.date', locale),
              value: fmt(stats, 'year.busiestDay.prompts', locale),
              unit: labels.prompts,
            }
          : null,
      };
    }
    case 'habits': {
      const hours = y ? stats.year.hourPrompts : stats.rhythm?.hourMs;
      const values =
        Array.isArray(hours) && hours.length === 24 ? hours.map((v) => (finite(v) ? v : 0)) : [];
      const peak = values.length > 0 ? values.indexOf(Math.max(...values)) : -1;
      const tickText = new Intl.DateTimeFormat(locale, { hour: 'numeric', timeZone: 'UTC' });
      // A favourite hour, not a clock: "3 PM" in twelve-hour languages, "15:00" in the others.
      const twelve = /^h1[12]$/.test(tickText.resolvedOptions().hourCycle ?? '');
      const peakFormat = twelve
        ? tickText
        : new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });
      const hourText = (h) => nbsp(peakFormat.format(Date.UTC(2000, 0, 1, h)));
      const max = Math.max(1, ...values);
      return {
        bars: values.map((v) => v / max),
        peak,
        peakText: peak >= 0 && values[peak] > 0 ? hourText(peak) : null,
        peakLabel: labels.favouriteHour,
        counters: counterRows(stats, locale, labels),
        // A year takes the counters from the recent transcripts only: they carry that window.
        countersRange: y ? countedIn(fmt(stats, 'period.label', locale), labels) : null,
        ticks: [0, 6, 12, 18].map((h) => ({
          hour: h,
          text: tickText.format(Date.UTC(2000, 0, 1, h)),
        })),
      };
    }
    case 'models': {
      const list = Array.isArray(stats.year.modelTokens) ? stats.year.modelTokens.slice(0, 4) : [];
      const max = Math.max(1, ...list.map((m) => (finite(m.tokens) ? m.tokens : 0)));
      const cost = stats.year.cost ?? {};
      // The tokens and the exact cost come from the stats cache, which may start later.
      const cacheDay = cacheSince(stats, locale, labels);
      let price = null;
      if (finite(cost.exactYearUsd)) {
        price = {
          value: fmt(stats, 'year.cost.exactYearUsd', locale),
          note: labels.apiEquivalent,
          range: cacheDay,
        };
      } else if (finite(cost.recentUsd)) {
        price = {
          value: fmt(stats, 'year.cost.recentUsd', locale),
          note: labels.apiEquivalent,
          range: fmt(stats, 'year.cost.recentLabel', locale),
        };
      }
      return {
        rows: list.map((m) => ({
          name: String(m.model ?? m.family ?? ''),
          // Three significant digits on every row, so "870M" never sits by "864.8M".
          value: finite(m.tokens)
            ? nbsp(number(m.tokens, locale, { notation: 'compact', maximumSignificantDigits: 3 }))
            : '',
          share: finite(m.tokens) ? m.tokens / max : 0,
        })),
        since: list.length > 0 ? cacheDay : null,
        price,
      };
    }
    case 'persona': {
      const title = y ? stats.year.persona?.title : stats.persona?.title;
      return {
        persona: typeof title === 'string' ? title : '',
        titleIsPersona: ctx.title === title,
      };
    }
    case 'note':
      return {};
    case 'receipt':
      return {
        rows: receiptRows(stats, period, locale, labels),
        since: y ? dataSince(stats, locale, labels) : historyNote(stats, locale, labels),
        bars: barcode(stats),
      };
    default:
      return {};
  }
}

// --- files ------------------------------------------------------------------------------------

function isInside(child, parent) {
  const rel = relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

function realOrSelf(p) {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
}

/** Creates outDir, or empties it only when a previous build left the marker. Throws otherwise. */
function prepareOutDir(outDir) {
  const template = realOrSelf(TEMPLATE_DIR);
  const target = existsSync(outDir) ? realOrSelf(outDir) : outDir;
  if (isInside(target, template) || isInside(resolve(outDir), TEMPLATE_DIR)) {
    throw new Error(`${outDir}: the output folder cannot be the template folder or inside it`);
  }
  if (isInside(template, target)) {
    throw new Error(`${outDir}: the output folder cannot contain the template folder`);
  }
  if (!existsSync(outDir)) {
    mkdirSync(outDir, { recursive: true });
    return;
  }
  if (!statSync(outDir).isDirectory()) throw new Error(`${outDir}: not a folder`);
  const entries = readdirSync(outDir);
  if (entries.length === 0) return;
  if (!entries.includes(MARKER)) {
    throw new Error(
      `${outDir}: folder is not empty and was not made by build-video; pick a new folder`,
    );
  }
  for (const entry of entries) rmSync(join(outDir, entry), { recursive: true, force: true });
}

function checkAudio(audio) {
  const ext = extname(audio).toLowerCase();
  if (!AUDIO_EXTENSIONS.includes(ext)) {
    throw new Error(`audio: ${audio} must be one of ${AUDIO_EXTENSIONS.join(', ')}`);
  }
  let ok = false;
  try {
    ok = statSync(audio).isFile();
  } catch {
    ok = false;
  }
  if (!ok) throw new Error(`audio: ${audio} is not a readable file`);
  return ext;
}

/** Fills %%NAME%% and /*%%NAME%%*\/ in one pass, so a value can never inject another slot. */
function render(template, values) {
  return template.replace(/\/\*%%([A-Z_]+)%%\*\/|%%([A-Z_]+)%%/g, (whole, a, b) => {
    const key = a ?? b;
    if (!Object.hasOwn(values, key)) throw new Error(`template: unknown slot ${whole}`);
    return values[key];
  });
}

function indexHtml(scenes, durationS, audio, lang) {
  const hosts = scenes
    .map(
      (s) => `      <div
        id="${s.id}"
        data-composition-id="${s.id}"
        data-composition-src="compositions/${s.id}.html"
        data-start="${s.start}"
        data-duration="${s.duration}"
        data-track-index="1"
        data-track-kind="graphics"
        data-width="${WIDTH}"
        data-height="${HEIGHT}"
      ></div>`,
    )
    .join('\n');
  const sound = audio
    ? `\n      <audio id="soundtrack" class="clip" src="assets/audio${audio}" data-start="0" data-duration="${durationS}" data-volume="1" data-track-index="2" data-fade-out="1"></audio>`
    : '';
  return `<!doctype html>
<html lang="${lang}">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=${WIDTH}, height=${HEIGHT}" />
    <script src="${GSAP_URL}"></script>
    <link rel="stylesheet" href="styles.css" />
  </head>
  <body>
    <div id="root" data-composition-id="main" data-start="0" data-duration="${durationS}" data-width="${WIDTH}" data-height="${HEIGHT}">
${hosts}${sound}
    </div>
    <script>
      window.__timelines = window.__timelines || {};
      window.__timelines["main"] = gsap.timeline({ paused: true });
    </script>
  </body>
</html>
`;
}

/**
 * @param {{ story: object, stats: object, outDir: string, audio?: string }} opts
 * @returns {Promise<{ dir: string, durationS: number }>}
 */
export async function buildVideo({ story, stats, outDir, audio }) {
  const result = validateStory(story, stats);
  if (!result.ok) throw new Error(`story.json is not valid:\n${result.errors.join('\n')}`);
  const dir = resolve(outDir);
  const audioExt = audio === undefined ? null : checkAudio(audio);
  const period = story.period;
  const locale = resolveLocale(story.lang);
  const labels = labelsFor(locale);
  const aliased = aliasStats(stats, period, story.hiddenProjects);
  const seconds = period === 'year' ? SCENE_SECONDS : SCENE_SECONDS_MONTH;
  const order = period === 'year' ? YEAR_SCENES : MONTH_SCENES;

  const scenes = [];
  let start = 0;
  for (const id of order) {
    const scene = story.scenes.find((s) => s.id === id);
    if (scene.skip === true) continue;
    const duration = seconds[id];
    scenes.push({
      id,
      title: fill(scene.title, aliased, locale),
      line: fill(scene.line, aliased, locale),
      start,
      duration,
    });
    start += duration;
  }
  const durationS = start;

  // Everything is computed before the first write, so a bad input leaves the disk untouched.
  const files = scenes.map((s, i) => {
    const prev = i === 0 ? null : SCENE_STYLE[scenes[i - 1].id].ground;
    const data = {
      ...sceneData(s.id, { stats: aliased, period, locale, labels, title: s.title }),
      index: i + 1,
      total: scenes.length,
      locale,
      duration: s.duration,
      ground: SCENE_STYLE[s.id].ground,
      prevGround: prev,
    };
    const source = readFileSync(join(TEMPLATE_DIR, 'compositions', `${s.id}.html`), 'utf8');
    const html = render(source, {
      TITLE: escapeHtml(s.title),
      LINE: escapeHtml(s.line),
      DATA: scriptJson(data),
      REGISTER: SCENE_STYLE[s.id].register,
      FONT_FACES,
      RUNTIME: readFileSync(join(TEMPLATE_DIR, 'runtime.js'), 'utf8'),
    });
    return [s.id, html];
  });

  // Read before prepareOutDir: on a rebuild the audio may be the copy inside outDir.
  const audioBytes = audioExt ? readFileSync(audio) : null;
  prepareOutDir(dir);
  writeFileSync(join(dir, MARKER), 'Built by burnreceipt build-video.mjs; safe to rebuild.\n');
  copyFileSync(join(TEMPLATE_DIR, 'styles.css'), join(dir, 'styles.css'));
  cpSync(join(TEMPLATE_DIR, 'assets'), join(dir, 'assets'), { recursive: true });
  mkdirSync(join(dir, 'compositions'));
  for (const [id, html] of files) writeFileSync(join(dir, 'compositions', `${id}.html`), html);
  if (audioBytes) writeFileSync(join(dir, 'assets', `audio${audioExt}`), audioBytes);
  writeFileSync(join(dir, 'index.html'), indexHtml(scenes, durationS, audioExt, locale));
  writeFileSync(join(dir, 'stats.json'), `${JSON.stringify(aliased, null, 2)}\n`);
  const resolved = { version: 1, period, lang: locale, scenes };
  writeFileSync(join(dir, 'story.json'), `${JSON.stringify(resolved, null, 2)}\n`);
  return { dir, durationS };
}

// --- CLI --------------------------------------------------------------------------------------

const USAGE = 'usage: node build-video.mjs <story.json> <stats.json> <outDir> [--audio <file>]\n';

function parseArgs(args) {
  const positional = [];
  let audio;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--audio') {
      if (audio !== undefined || i + 1 >= args.length) return null;
      audio = args[++i];
    } else if (args[i].startsWith('--')) {
      return null;
    } else {
      positional.push(args[i]);
    }
  }
  return positional.length === 3 ? { files: positional, audio } : null;
}

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    const what = e instanceof SyntaxError ? 'invalid JSON' : 'cannot read';
    throw new Error(`${file}: ${what} (${e instanceof Error ? e.message : String(e)})`);
  }
}

async function cli(args) {
  const parsed = parseArgs(args);
  if (parsed === null) {
    process.stderr.write(USAGE);
    return 2;
  }
  const [storyFile, statsFile, outDir] = parsed.files;
  try {
    const story = readJson(storyFile);
    const stats = readJson(statsFile);
    const result = await buildVideo({ story, stats, outDir, audio: parsed.audio });
    process.stdout.write(`${JSON.stringify(result)}\n`);
    return 0;
  } catch (e) {
    process.stderr.write(`${e instanceof Error ? e.message : String(e)}\n`);
    return 1;
  }
}

/** Same check as validate-story.mjs: argv[1] compared after resolving symlinks. */
function isMain() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMain()) {
  process.exitCode = await cli(process.argv.slice(2));
}
