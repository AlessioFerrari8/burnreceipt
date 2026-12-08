import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  buildVideo,
  formatValue,
  SCENE_SECONDS,
  SCENE_SECONDS_MONTH,
} from '../../plugin/skills/wrapped/scripts/build-video.mjs';
import type { Story } from '../../plugin/skills/wrapped/scripts/validate-story.mjs';
import { type Io, main } from '../../src/cli';
import { COLORS, HEAT_COLORS } from '../../src/render/theme';
import { writeFixtureTree, writeYearSources } from '../helpers/fixture';
import { tmpDir } from '../helpers/pipeline';

const SKILL_DIR = fileURLToPath(new URL('../../plugin/skills/wrapped/', import.meta.url));
const SCRIPTS = join(SKILL_DIR, 'scripts');
const SCRIPT = join(SCRIPTS, 'build-video.mjs');
const TEMPLATE = join(SKILL_DIR, 'template');
const FONTS = fileURLToPath(new URL('../../fonts/', import.meta.url));
const NOW = Date.parse('2026-10-11T12:00:00Z');
const NBSP = '\u00a0';

// biome-ignore lint/suspicious/noExplicitAny: stats are JSON from the CLI, walked freely by the tests.
type Stats = Record<string, any>;

async function runJson(args: string[]): Promise<Stats> {
  const out: string[] = [];
  const io: Io = {
    out: (s) => out.push(s),
    err: () => undefined,
    progress: () => undefined,
    ctx: { env: {}, nowMs: NOW, isTTY: false, homeDir: tmpDir('br-home-'), systemTz: 'UTC' },
  };
  expect(await main(args, io)).toBe(0);
  return JSON.parse(out.join('\n'));
}

let yearStats: Stats;
let monthStats: Stats;

beforeAll(async () => {
  const root = tmpDir('br-claude-');
  writeFixtureTree(root);
  writeYearSources(root);
  yearStats = await runJson(['--year', '2026', '--json', '--include-names', '--claude-dir', root]);
  monthStats = await runJson(['--demo', '--json', '--include-names']);
});

const clone = <T>(v: T): T => structuredClone(v);

function yearStory(patch: Partial<Story> = {}): Story {
  const story = JSON.parse(readFileSync(join(SKILL_DIR, 'story.example.json'), 'utf8'));
  return { ...story, ...patch };
}

function monthStory(): Story {
  return {
    version: 1,
    period: 'month',
    lang: 'it',
    hiddenProjects: [],
    scenes: [
      { id: 'intro', title: 'Il tuo mese con Claude Code', line: 'Dal {{period.startDay}}.' },
      { id: 'hours', title: 'Ore vere', line: '{{activeMs}} di lavoro attivo.' },
      { id: 'map', title: 'La mappa', line: 'Giorni pieni, notti corte.' },
      { id: 'project', title: '{{projects.top.0.name}}', line: 'Il progetto del mese.' },
      { id: 'habits', title: 'Abitudini', line: '{{prompts.count}} prompt.' },
      { id: 'persona', title: '{{persona.title}}', line: '{{persona.reason}}' },
      { id: 'receipt', title: 'Lo scontrino', line: '' },
    ],
  };
}

function withScene(story: Story, id: string, patch: Record<string, unknown>): Story {
  return { ...story, scenes: story.scenes.map((s) => (s.id === id ? { ...s, ...patch } : s)) };
}

function outDir(): string {
  return join(tmpDir('br-video-'), 'video');
}

function walk(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .map((f) => join(dir, f))
    .filter((f) => statSync(f).isFile())
    .sort();
}

function hashTree(dir: string): string {
  const h = createHash('sha256');
  for (const f of walk(dir)) h.update(relative(dir, f)).update(readFileSync(f));
  return h.digest('hex');
}

const read = (...p: string[]) => readFileSync(join(...p), 'utf8');

function resolvedStory(dir: string): { lang: string; scenes: Stats[] } {
  return JSON.parse(read(dir, 'story.json'));
}

/** The data a build injects into one scene (a yearly build unless another story is given). */
async function scene(stats: Stats, id: string, story = yearStory()): Promise<Stats> {
  const dir = outDir();
  await buildVideo({ story, stats, outDir: dir });
  const html = read(dir, 'compositions', `${id}.html`);
  const json = new RegExp(`<script type="application/json" id="${id}-data">(.*?)</script>`, 's');
  return JSON.parse(json.exec(html)?.[1] ?? 'null');
}

describe('scene durations', () => {
  it('match the plan: 45 s for a year, 23 s for a month', () => {
    expect(Object.values(SCENE_SECONDS).reduce((a, b) => a + b, 0)).toBe(45);
    expect(Object.values(SCENE_SECONDS_MONTH).reduce((a, b) => a + (b ?? 0), 0)).toBe(23);
    expect(Object.keys(SCENE_SECONDS_MONTH)).toEqual([
      'intro',
      'hours',
      'map',
      'project',
      'habits',
      'persona',
      'receipt',
    ]);
  });

  it('duration is the sum of non-skipped scenes', async () => {
    const year = await buildVideo({ story: yearStory(), stats: yearStats, outDir: outDir() });
    expect(year.durationS).toBe(45);
    const month = await buildVideo({ story: monthStory(), stats: monthStats, outDir: outDir() });
    expect(month.durationS).toBe(23);
    const skipped = withScene(yearStory(), 'top3', { skip: true });
    const short = await buildVideo({ story: skipped, stats: yearStats, outDir: outDir() });
    expect(short.durationS).toBe(41);
  });

  it('a skipped scene produces no file and no host', async () => {
    const dir = outDir();
    await buildVideo({
      story: withScene(yearStory(), 'top3', { skip: true }),
      stats: yearStats,
      outDir: dir,
    });
    expect(existsSync(join(dir, 'compositions', 'top3.html'))).toBe(false);
    expect(existsSync(join(dir, 'compositions', 'wildest.html'))).toBe(true);
    const index = read(dir, 'index.html');
    expect(index).not.toContain('id="top3"');
    expect(index).not.toContain('top3.html');
    expect(resolvedStory(dir).scenes.map((s) => s.id)).not.toContain('top3');
  });
});

describe('index.html', () => {
  it('has data-width 1080, data-height 1920 and the computed data-duration', async () => {
    const dir = outDir();
    const { dir: abs, durationS } = await buildVideo({
      story: withScene(yearStory(), 'note', { skip: true }),
      stats: yearStats,
      outDir: dir,
    });
    expect(abs).toBe(dir);
    expect(durationS).toBe(41);
    const index = read(dir, 'index.html');
    expect(index).toMatch(
      /data-composition-id="main" data-start="0" data-duration="41" data-width="1080" data-height="1920"/,
    );
    const hosts = [
      ...index.matchAll(/<div\s+id="(\w+)"\s+data-composition-id="(\w+)"([^>]*)>/g),
    ].filter((m) => m[1] !== 'root');
    const ids = hosts.map((m) => m[1]);
    expect(ids).toEqual([
      'intro',
      'hours',
      'map',
      'project',
      'top3',
      'wildest',
      'habits',
      'models',
      'persona',
      'receipt',
    ]);
    let start = 0;
    for (const [, id, compId, attrs] of hosts) {
      expect(compId).toBe(id);
      expect(attrs).toContain(`data-composition-src="compositions/${id}.html"`);
      expect(attrs).toContain(`data-start="${start}"`);
      expect(attrs).toContain(`data-duration="${SCENE_SECONDS[id as keyof typeof SCENE_SECONDS]}"`);
      expect(attrs).toContain('data-width="1080"');
      expect(attrs).toContain('data-height="1920"');
      expect(attrs).toContain('data-track-index="1"');
      expect(attrs).toContain('data-track-kind="graphics"');
      start += SCENE_SECONDS[id as keyof typeof SCENE_SECONDS];
      const scene = read(dir, 'compositions', `${id}.html`);
      expect(scene).toMatch(
        new RegExp(`id="root" data-composition-id="${id}" data-width="1080" data-height="1920"`),
      );
      expect(scene).toContain(`window.__timelines["${id}"]`);
      expect(scene).not.toMatch(/%%\w+%%/);
    }
    expect(start).toBe(41);
  });

  it('writes the resolved story with start and duration and no skipped text', async () => {
    const dir = outDir();
    const story = withScene(yearStory(), 'note', { skip: true, line: 'Secret skipped words.' });
    await buildVideo({ story, stats: yearStats, outDir: dir });
    const resolved = resolvedStory(dir);
    expect(resolved).toMatchObject({ version: 1, period: 'year', lang: 'en' });
    expect(resolved.scenes[1]).toMatchObject({ id: 'hours', start: 3, duration: 4 });
    expect(resolved.scenes[0].title).toBe('Your 2026 with Claude Code');
    for (const f of walk(dir)) expect(readFileSync(f, 'utf8')).not.toContain('Secret skipped');
  });
});

describe('scene data', () => {
  it('marks history-only days of a month as partial, without an invented intensity', async () => {
    const stats = clone(monthStats);
    const day = stats.period.startDay;
    delete stats.rhythm.dayMs[day];
    stats.prompts.fromHistory = 3;
    stats.prompts.fromHistoryDays = { from: day, to: day };
    const dir = outDir();
    await buildVideo({ story: monthStory(), stats, outDir: dir });
    const html = read(dir, 'compositions', 'map.html');
    const json = /<script type="application\/json" id="map-data">(.*?)<\/script>/s.exec(html);
    const data = JSON.parse(json?.[1] ?? 'null');
    const cells = data.weeks.flat().filter((c: { level: number }) => c.level >= 0);
    expect(cells[0]).toMatchObject({ partial: true, level: 0 });
    expect(cells.filter((c: { partial: boolean }) => c.partial)).toHaveLength(1);
  });

  it('names the month on the 1st when the window of a month runs into the next', async () => {
    const map = await scene(monthStats, 'map', monthStory());
    const cells = map.weeks.flat().filter((c: { level: number }) => c.level >= 0);
    // The demo window runs from 11 September to 11 October: two cells read "11".
    expect(cells[0]).toMatchObject({ day: '11', month: null });
    const first = cells.find((c: { day: string }) => c.day === '1');
    expect(first.month).toBe('ott');
    expect(cells.filter((c: { month: string | null }) => c.month !== null)).toHaveLength(1);
  });

  it('numbers every shown scene for the header', async () => {
    const story = withScene(yearStory(), 'top3', { skip: true });
    expect(await scene(yearStats, 'intro', story)).toMatchObject({ index: 1, total: 10 });
    expect(await scene(yearStats, 'wildest', story)).toMatchObject({ index: 5, total: 10 });
    expect(await scene(yearStats, 'receipt', story)).toMatchObject({ index: 10, total: 10 });
  });

  it('lays the year out month by month and marks the days after the last one as future', async () => {
    const stats = clone(yearStats);
    stats.period.endDay = '2026-10-11';
    stats.year.dayPrompts = { '2026-01-01': 4, '2026-10-11': 8 };
    const map = await scene(stats, 'map');
    expect(map.mode).toBe('year');
    expect(map.months).toHaveLength(12);
    expect(map.months.map((m: Stats) => m.days.length)).toEqual([
      31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31,
    ]);
    // 1 January 2026 is a Thursday: three empty cells before it, Monday first.
    expect(map.months[0]).toMatchObject({ label: 'Jan', lead: 3 });
    expect(map.months[0].days[0]).toBe(2);
    expect(map.months[9].days[10]).toBe(4);
    expect(map.months[9].days[11]).toBe(-2);
    expect(map.months[11].days.every((l: number) => l === -2)).toBe(true);
    const before = map.months.flatMap((m: Stats) => m.days).slice(0, 284);
    expect(before.every((l: number) => l >= 0)).toBe(true);
    expect(map.future).toBe('still to come');

    stats.period.endDay = '2026-12-31';
    const past = await scene(stats, 'map');
    expect(past.months.flatMap((m: Stats) => m.days).every((l: number) => l >= 0)).toBe(true);
    expect(past.future).toBeNull();
  });

  it('splits the yearly hours into their exact and estimated parts', async () => {
    const stats = clone(yearStats);
    stats.year.activeHours = { value: 412, estimated: true, exactPart: 40, estimatedPart: 372 };
    expect((await scene(stats, 'hours')).parts).toEqual({
      exact: 40 / 412,
      exactText: `40${NBSP}h`,
      exactLabel: 'exact',
      estimatedText: `≈${NBSP}372${NBSP}h`,
      estimatedLabel: 'estimate',
    });
    const it = await scene(stats, 'hours', yearStory({ lang: 'it' }));
    expect(it.parts).toMatchObject({ exactLabel: 'esatte', estimatedLabel: 'stima' });
    expect((await scene(monthStats, 'hours', monthStory())).parts).toBeNull();
  });

  it('gives the habits scene the counters and the favourite hour', async () => {
    const stats = clone(yearStats);
    stats.counters = {
      continue: 12,
      yes: 3,
      please: 0,
      thanks: 5,
      interrupt: 2,
      absolutelyRight: 7,
    };
    stats.period.label = '2026-09-11 .. 2026-10-11';
    stats.year.hourPrompts = Array.from({ length: 24 }, (_, h) => (h === 15 ? 9 : 1));
    const habits = await scene(stats, 'habits');
    expect(habits.counters).toEqual([
      { label: '“you’re absolutely right”', value: '7' },
      { label: '“continue”', value: '12' },
      { label: '“thanks”', value: '5' },
      { label: 'interruptions', value: '2' },
    ]);
    // In a year the counters come from the recent transcripts only: they carry their window.
    expect(habits.countersRange).toMatch(/^counted\sSep\s11\s.\sOct\s11,\s2026$/);
    expect(habits).toMatchObject({ peak: 15, peakLabel: 'favourite hour' });
    // A favourite hour, not a clock: "3 PM" where the language counts in twelve, "15:00" else.
    expect(habits.peakText).toBe(`3${NBSP}PM`);

    const it = await scene(stats, 'habits', yearStory({ lang: 'it' }));
    expect(it.peakLabel).toBe('ora preferita');
    expect(it.peakText).toBe('15:00');
    expect(it.countersRange).toMatch(/^contati\s11\sset\s.\s11\sott\s2026$/);
    expect(it.counters[3]).toEqual({ label: 'interruzioni', value: '2' });

    delete stats.counters;
    expect((await scene(stats, 'habits')).counters).toEqual([]);
    const month = await scene(monthStats, 'habits', monthStory());
    expect(month.countersRange).toBeNull();
    expect(month.counters.length).toBeGreaterThan(0);
  });

  it('shows the deleted days of a month in the intro, the map legend and the receipt', async () => {
    const stats = clone(monthStats);
    const from = stats.period.startDay;
    const to = new Date(Date.parse(`${from}T00:00:00Z`) + 2 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    for (const d of [from, to]) delete stats.rhythm.dayMs[d];
    stats.prompts.fromHistory = 57;
    stats.prompts.fromHistoryDays = { from, to };
    const range = new Intl.DateTimeFormat('it', { day: 'numeric', month: 'short', timeZone: 'UTC' })
      .formatRange(Date.parse(`${from}T00:00:00Z`), Date.parse(`${to}T00:00:00Z`))
      .replace(/\s/g, NBSP);
    const note = `${range}: solo prompt`;
    expect((await scene(stats, 'intro', monthStory())).since).toBe(note);
    expect((await scene(stats, 'map', monthStory())).legend).toBe('solo prompt, dalla history');
    const receipt = await scene(stats, 'receipt', monthStory());
    expect(receipt.since).toBe(note);
    const prompts = receipt.rows.findIndex((r: Stats) => r.label === 'prompt');
    expect(receipt.rows[prompts + 1]).toEqual({ label: 'prompt (solo history)', value: '57' });

    expect((await scene(monthStats, 'intro', monthStory())).since).toBeNull();
    expect((await scene(monthStats, 'map', monthStory())).legend).toBeNull();
    const plain = await scene(monthStats, 'receipt', monthStory());
    expect(plain.since).toBeNull();
    expect(plain.rows.map((r: Stats) => r.label)).not.toContain('prompt (solo history)');
  });

  it('names the two records of the wildest scene', async () => {
    const wildest = await scene(yearStats, 'wildest');
    expect(wildest.session.label).toBe('longest session');
    expect(wildest.day.label).toBe('busiest day');
    const it = await scene(yearStats, 'wildest', yearStory({ lang: 'it' }));
    expect([it.session.label, it.day.label]).toEqual(['sessione più lunga', 'giorno più pieno']);
  });

  it('backs the hours of a month with their days and longest session', async () => {
    const stats = clone(monthStats);
    stats.activeMs = 30 * 3_600_000;
    stats.rhythm.activeDays = 12;
    stats.sessions.longest.activeMs = 90 * 60_000;
    const story = { ...monthStory(), lang: 'en' };
    expect((await scene(stats, 'hours', story)).rows).toEqual([
      { label: 'active days', value: '12' },
      { label: 'per active day', value: `2.5${NBSP}h` },
      { label: 'longest session', value: `1.5${NBSP}h` },
    ]);
    delete stats.sessions.longest;
    stats.rhythm.activeDays = 0;
    expect((await scene(stats, 'hours', story)).rows).toEqual([]);
    expect((await scene(yearStats, 'hours')).rows).toEqual([]);
  });

  it('gives the project of a month its share of the hours', async () => {
    const stats = clone(monthStats);
    stats.activeMs = 40 * 3_600_000;
    stats.projects.top[0].activeMs = 10 * 3_600_000;
    const story = { ...monthStory(), lang: 'en' };
    expect((await scene(stats, 'project', story)).share).toEqual({
      value: 0.25,
      text: '25%',
      label: 'of the hours',
    });
    const it = await scene(stats, 'project', monthStory());
    expect(it.share.label).toBe('delle ore');
    expect((await scene(yearStats, 'project')).share).toBeNull();
  });

  it('places the top project on the calendar of the year', async () => {
    const stats = clone(yearStats);
    Object.assign(stats.year.projects.top[0], { firstDay: '2026-01-01', lastDay: '2026-07-02' });
    const project = await scene(stats, 'project');
    expect(project.span).toEqual({ from: 0, to: 183 / 365 });
    expect(project.ticks).toEqual(['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D']);
    expect((await scene(monthStats, 'project', monthStory())).span).toBeNull();
  });
});

describe('models scene dates the stats cache', () => {
  /** Stats whose history, stats cache and transcripts start on the given days. */
  function covered(history: string, cache: string | null, cost: Stats): Stats {
    const stats = clone(yearStats);
    stats.year.coverage = {
      history: { from: history, to: '2026-10-11' },
      statsCache: cache === null ? null : { from: cache, to: '2026-10-10' },
      transcripts: { from: '2026-10-01', to: '2026-10-11' },
    };
    stats.year.modelTokens = [{ model: 'claude-opus-5-5', family: 'opus', tokens: 1_000_000 }];
    stats.year.cost = { exactYearUsd: null, recentUsd: null, recentLabel: null, ...cost };
    return stats;
  }

  it('gives the exact cost and the tokens the day the cache starts (spec §4 example)', async () => {
    // History from 25 April, cache from 11 August: the intro says "data from April 25", but the
    // tokens and the exact cost only cover the cache.
    const stats = covered('2026-04-25', '2026-08-11', { exactYearUsd: 1234.4 });
    expect((await scene(stats, 'intro')).since).toBe(`data from April${NBSP}25`);
    const models = await scene(stats, 'models');
    expect(models.since).toBe(`data from August${NBSP}11`);
    expect(models.price).toEqual({
      value: '$1,234',
      note: 'API-equivalent',
      range: `data from August${NBSP}11`,
    });
  });

  it('dates the cache even when the rest of the year is covered from 1 January', async () => {
    const stats = covered('2026-01-01', '2026-08-11', { exactYearUsd: 99 });
    expect((await scene(stats, 'intro')).since).toBeNull();
    const models = await scene(stats, 'models');
    expect(models.since).toBe(`data from August${NBSP}11`);
    expect(models.price.range).toBe(`data from August${NBSP}11`);
  });

  it('adds no date when the intro already gives the day the cache starts', async () => {
    const stats = covered('2026-08-11', '2026-08-11', { exactYearUsd: 99 });
    expect((await scene(stats, 'intro')).since).toBe(`data from August${NBSP}11`);
    const models = await scene(stats, 'models');
    expect(models.since).toBeNull();
    expect(models.price.range).toBeNull();
  });

  it('keeps the recent window as the range of the recent cost', async () => {
    const stats = covered('2026-01-01', '2026-01-01', {
      recentUsd: 12.5,
      recentLabel: '2026-09-11 .. 2026-10-10',
    });
    const models = await scene(stats, 'models');
    expect(models.since).toBeNull();
    expect(models.price.value).toBe('$12.50');
    expect(models.price.range).toMatch(/^Sep\s11\s.\sOct\s10,\s2026$/);
  });

  it('dates nothing without a cache', async () => {
    const stats = covered('2026-04-25', null, { recentUsd: 12.5, recentLabel: null });
    stats.year.modelTokens = [];
    const story = withScene(yearStory(), 'models', { line: 'No tokens to show.' });
    expect((await scene(stats, 'models', story)).since).toBeNull();
  });

  it('dates the cost alone when there is no token row to date', async () => {
    const stats = covered('2026-04-25', '2026-08-11', { exactYearUsd: 99 });
    stats.year.modelTokens = [];
    const story = withScene(yearStory(), 'models', { line: 'No tokens to show.' });
    const models = await scene(stats, 'models', story);
    expect(models.rows).toEqual([]);
    expect(models.since).toBeNull();
    expect(models.price.range).toBe(`data from August${NBSP}11`);
  });

  it('gives every token row the same precision', async () => {
    const stats = covered('2026-01-01', '2026-01-01', { exactYearUsd: 99 });
    stats.year.modelTokens = [
      { model: 'claude-opus-5-5', family: 'opus', tokens: 1_760_117_740 },
      { model: 'claude-sonnet-5-5', family: 'sonnet', tokens: 870_013_599 },
      { model: 'claude-haiku-4-5', family: 'haiku', tokens: 864_793_946 },
    ];
    const models = await scene(stats, 'models');
    expect(models.rows.map((r: Stats) => r.value)).toEqual(['1.76B', '870M', '865M']);
  });

  it('writes the date in the language of the story', async () => {
    const stats = covered('2026-04-25', '2026-08-12', { exactYearUsd: 99 });
    const models = await scene(stats, 'models', yearStory({ lang: 'it' }));
    expect(models.since).toBe(`dati dal 12${NBSP}agosto`);
    expect(models.price.range).toBe(`dati dal 12${NBSP}agosto`);
  });

  it.each([
    ['2026-08-01', `dati dall’1${NBSP}agosto`],
    ['2026-08-08', `dati dall’8${NBSP}agosto`],
    ['2026-08-11', `dati dall’11${NBSP}agosto`],
    ['2026-08-18', `dati dal 18${NBSP}agosto`],
  ])('elides the Italian article before %s', async (cacheStart, expected) => {
    const stats = covered('2026-04-25', cacheStart, { exactYearUsd: 99 });
    const models = await scene(stats, 'models', yearStory({ lang: 'it' }));
    expect(models.since).toBe(expected);
  });

  it('the template shows the date under the token rows, and nothing when there is none', () => {
    const html = read(join(TEMPLATE, 'compositions'), 'models.html');
    expect(html).toMatch(/<div id="models-list"><\/div>\s*<div id="models-since" class="br-mono">/);
    expect(html).toContain('BR.text("models-since", data.since)');
    expect(html).toMatch(/if \(!data\.since\) since\.style\.display = "none";/);
  });
});

describe('audio', () => {
  it('audio option copies the file and adds an <audio> clip trimmed to the duration', async () => {
    // & and ' are HTML-special yet valid in a Windows file name (" < > are not).
    const src = join(tmpDir('br-audio-'), "My Song & 'x'.mp3");
    const bytes = Buffer.from([0x49, 0x44, 0x33, 0, 1, 2, 3, 255, 254]);
    writeFileSync(src, bytes);
    const dir = outDir();
    await buildVideo({ story: yearStory(), stats: yearStats, outDir: dir, audio: src });
    expect(readFileSync(join(dir, 'assets', 'audio.mp3')).equals(bytes)).toBe(true);
    const index = read(dir, 'index.html');
    expect(index).toMatch(
      /<audio id="soundtrack" class="clip" src="assets\/audio\.mp3" data-start="0" data-duration="45" data-volume="1" data-track-index="2"/,
    );
    expect(index).not.toContain('My Song');
  });

  it('without audio there is no <audio> and no audio file', async () => {
    const dir = outDir();
    await buildVideo({ story: yearStory(), stats: yearStats, outDir: dir });
    expect(read(dir, 'index.html')).not.toContain('<audio');
    expect(readdirSync(join(dir, 'assets')).filter((f) => f.startsWith('audio'))).toEqual([]);
  });

  it('index.html declares the story language', async () => {
    const dir = outDir();
    await buildVideo({ story: yearStory({ lang: 'it' }), stats: yearStats, outDir: dir });
    expect(read(dir, 'index.html')).toContain('<html lang="it">');
  });

  it('a rebuild can reuse the audio already copied into the output folder', async () => {
    const src = join(tmpDir('br-audio-'), 'song.mp3');
    const bytes = Buffer.from([0x49, 0x44, 0x33, 9, 8, 7]);
    writeFileSync(src, bytes);
    const dir = outDir();
    await buildVideo({ story: yearStory(), stats: yearStats, outDir: dir, audio: src });
    const inside = join(dir, 'assets', 'audio.mp3');
    await buildVideo({ story: yearStory(), stats: yearStats, outDir: dir, audio: inside });
    expect(readFileSync(inside).equals(bytes)).toBe(true);
    expect(read(dir, 'index.html')).toContain('src="assets/audio.mp3"');
  });

  it('rejects an audio file with another extension or a folder', async () => {
    const base = tmpDir('br-audio-');
    writeFileSync(join(base, 'a.txt'), 'x');
    mkdirSync(join(base, 'b.mp3'));
    for (const audio of [join(base, 'a.txt'), join(base, 'b.mp3'), join(base, 'missing.mp3')]) {
      await expect(
        buildVideo({ story: yearStory(), stats: yearStats, outDir: outDir(), audio }),
      ).rejects.toThrow(/audio/);
    }
  });
});

describe('formatValue', () => {
  it('placeholders are filled with Intl formatting in story.lang', async () => {
    const stats = clone(yearStats);
    stats.year.prompts = 1234;
    expect(formatValue('year.prompts', stats, 'it')).toBe('1.234');
    expect(formatValue('year.prompts', stats, 'en')).toBe('1,234');
    const dir = outDir();
    const story = withScene(yearStory({ lang: 'it' }), 'receipt', {
      line: '{{year.prompts}} prompts in {{year.year}}.',
    });
    await buildVideo({ story, stats, outDir: dir });
    const receipt = resolvedStory(dir).scenes.find((s) => s.id === 'receipt');
    expect(receipt?.line).toBe('1.234 prompts in 2026.');
  });

  it('prints the year without separators', () => {
    expect(formatValue('year.year', yearStats, 'it')).toBe('2026');
    expect(formatValue('year.year', yearStats, 'en')).toBe('2026');
  });

  it('the exact and estimated parts of the hours render as hours', () => {
    const stats = clone(yearStats);
    stats.year.activeHours = { ...stats.year.activeHours, exactPart: 47.2, estimatedPart: 3.25 };
    expect(formatValue('year.activeHours.exactPart', stats, 'en')).toBe(`47${NBSP}h`);
    expect(formatValue('year.activeHours.estimatedPart', stats, 'it')).toBe(`≈${NBSP}3,3${NBSP}h`);
  });

  it('estimated hours render as "≈ 412 h" plus the "estimate"/"stima" label', async () => {
    const stats = clone(yearStats);
    stats.year.activeHours = { ...stats.year.activeHours, value: 412.4 };
    expect(formatValue('year.activeHours', stats, 'en')).toBe(`≈${NBSP}412${NBSP}h`);
    stats.year.activeHours.value = 3.25;
    expect(formatValue('year.activeHours', stats, 'it')).toBe(`≈${NBSP}3,3${NBSP}h`);
    stats.year.activeHours.value = 412.4;
    for (const [lang, label] of [
      ['en', 'estimate'],
      ['it', 'stima'],
    ]) {
      const dir = outDir();
      await buildVideo({ story: yearStory({ lang }), stats, outDir: dir });
      const hours = read(dir, 'compositions', 'hours.html');
      expect(hours).toContain(`≈${NBSP}412${NBSP}h`);
      expect(hours).toContain(`"${label}"`);
    }
  });

  it('prints millisecond durations as exact hours or minutes', () => {
    expect(formatValue('activeMs', { activeMs: 168_802_219.7 }, 'en')).toBe(`47${NBSP}h`);
    expect(formatValue('activeMs', { activeMs: 5_400_000 }, 'en')).toBe(`1.5${NBSP}h`);
    expect(formatValue('a.durationMs', { a: { durationMs: 1_500_000 } }, 'en')).toBe(
      `25${NBSP}min`,
    );
  });

  it('array elements under an Ms key are durations too', () => {
    const hourMs = Array.from({ length: 24 }, (_, i) => (i === 10 ? 7_200_000 : 0));
    expect(formatValue('rhythm.hourMs.10', { rhythm: { hourMs } }, 'en')).toBe(`2.0${NBSP}h`);
  });

  it('formats dollars, tokens, shares and the busiest hour', () => {
    expect(formatValue('cost.totalUsd', { cost: { totalUsd: 111.877 } }, 'en')).toBe('$112');
    expect(formatValue('cost.totalUsd', { cost: { totalUsd: 0.038 } }, 'en')).toBe('$0.04');
    expect(formatValue('tokens.output', { tokens: { output: 2_283_104 } }, 'en')).toBe('2.3M');
    expect(formatValue('m.0.tokens', { m: [{ tokens: 834_443 }] }, 'en')).toBe('834.4K');
    expect(formatValue('m.0.share', { m: [{ share: 0.4895 }] }, 'en')).toBe('49%');
    expect(formatValue('r.busiestHour', { r: { busiestHour: 9 } }, 'it')).toBe('09:00');
  });

  it('formats a local day the same in every time zone', () => {
    const code = `import { formatValue } from ${JSON.stringify(pathToFileURL(SCRIPT).href)};
      process.stdout.write(formatValue('d', { d: '2026-03-02' }, 'en') + '|' +
        formatValue('r', { r: '2026-09-11 .. 2026-10-11' }, 'en'));`;
    const outs = ['UTC', 'Pacific/Kiritimati', 'America/Los_Angeles'].map((TZ) =>
      execFileSync(process.execPath, ['--input-type=module', '-e', code], {
        env: { ...process.env, TZ },
        encoding: 'utf8',
      }),
    );
    expect(outs[0].split('|')[0]).toBe(`March${NBSP}2`);
    expect(outs[0].split('|')[1]).toMatch(/^Sep\s11\s.\sOct\s11,\s2026$/);
    expect(new Set(outs).size).toBe(1);
  });

  it('falls back to en for a well-formed but unsupported locale', () => {
    expect(formatValue('n', { n: 1234 }, 'tlh')).toBe('1,234');
    expect(formatValue('n', { n: 7.26 }, 'en')).toBe('7.3');
    expect(formatValue('s', { s: 'Steady Shipper' }, 'it')).toBe('Steady Shipper');
  });

  it('throws on a value that cannot be printed', () => {
    expect(() => formatValue('a', { a: null }, 'en')).toThrow(/a/);
    expect(() => formatValue('__proto__.x', {}, 'en')).toThrow();
  });
});

describe('privacy and escaping', () => {
  it('hidden projects become aliases', async () => {
    const stats = clone(yearStats);
    const name = 'Zyx-Hidden-Client';
    stats.year.projects.top = [
      { ...stats.year.projects.top[0], name },
      { ...stats.year.projects.top[0], name: 'Project A' },
    ];
    stats.year.projects.count = 2;
    const dir = outDir();
    await buildVideo({
      story: yearStory({ hiddenProjects: [name] }),
      stats,
      outDir: dir,
    });
    for (const f of walk(dir)) {
      expect(readFileSync(f, 'utf8').toLowerCase()).not.toContain(name.toLowerCase());
    }
    const written = JSON.parse(read(dir, 'stats.json'));
    expect(written.year.projects.top.map((p: { name: string }) => p.name)).toEqual([
      'Project B',
      'Project A',
    ]);
    expect(resolvedStory(dir).scenes.find((s) => s.id === 'project')?.title).toBe('Project B');
  });

  it('a hidden yearly project leaves no trace in any file, root keys included', async () => {
    // A yearly export repeats project names at its root (the recent window): those go too.
    const name = 'secret-client-acme';
    expect(yearStats.year.projects.top.map((p: { name: string }) => p.name)).toEqual([name]);
    expect(yearStats.projects.top.map((p: { name: string }) => p.name)).toContain(name);
    expect(yearStats.sessions.longest.project).toBe(name);
    const dir = outDir();
    await buildVideo({
      story: yearStory({ hiddenProjects: [name] }),
      stats: yearStats,
      outDir: dir,
    });
    for (const f of walk(dir)) {
      expect(readFileSync(f, 'utf8').toLowerCase()).not.toContain(name);
    }
    const written = JSON.parse(read(dir, 'stats.json'));
    expect(written.year.projects.top[0].name).toBe('Project A');
    expect(written.projects.top[0].name).toBe('Project A');
    expect(written.sessions.longest.project).toBe('Project A');
  });

  it('only a whole value equal to a hidden name is aliased', async () => {
    const stats = clone(yearStats);
    stats.year.projects.top = [
      { ...stats.year.projects.top[0], name: 'app' },
      { ...stats.year.projects.top[0], name: 'arch' },
      { ...stats.year.projects.top[0], name: 'demo-app' },
    ];
    stats.year.projects.count = 3;
    stats.year.persona.title = 'Night Shift Architect';
    const dir = outDir();
    await buildVideo({
      story: yearStory({ hiddenProjects: ['app', 'arch'] }),
      stats,
      outDir: dir,
    });
    const written = JSON.parse(read(dir, 'stats.json'));
    expect(written.year.projects.top.map((p: { name: string }) => p.name)).toEqual([
      'Project A',
      'Project B',
      'demo-app',
    ]);
    expect(written.year.persona.title).toBe('Night Shift Architect');
    expect(resolvedStory(dir).scenes.find((s) => s.id === 'persona')?.title).toBe(
      'Night Shift Architect',
    );
  });

  it('names are HTML-escaped', async () => {
    const stats = clone(yearStats);
    stats.year.projects.top[0].name = '<b>&';
    const dir = outDir();
    await buildVideo({ story: yearStory(), stats, outDir: dir });
    const html = walk(dir).filter((f) => f.endsWith('.html'));
    for (const f of html) expect(readFileSync(f, 'utf8')).not.toContain('<b>&');
    expect(read(dir, 'compositions', 'project.html')).toContain('&lt;b&gt;&amp;');
  });

  it('a name cannot close the scene data script', async () => {
    const stats = clone(yearStats);
    stats.year.projects.top[0].name = 'x</script><img src=y>\u2028';
    const dir = outDir();
    await buildVideo({ story: yearStory(), stats, outDir: dir });
    for (const f of walk(dir).filter((p) => p.endsWith('.html'))) {
      const text = readFileSync(f, 'utf8');
      expect(text).not.toContain('</script><img');
      expect(text).not.toContain('<img src=y>');
      expect(text).not.toContain('\u2028');
    }
  });
});

describe('output folder', () => {
  it('writes only inside outDir and never changes the template', async () => {
    const parent = tmpDir('br-parent-');
    writeFileSync(join(parent, 'keep.txt'), 'keep');
    const before = readdirSync(parent).sort();
    const templateHash = hashTree(TEMPLATE);
    await buildVideo({ story: yearStory(), stats: yearStats, outDir: join(parent, 'video') });
    expect(readdirSync(parent).sort()).toEqual([...before, 'video'].sort());
    expect(read(parent, 'keep.txt')).toBe('keep');
    expect(hashTree(TEMPLATE)).toBe(templateHash);
    const files = walk(join(parent, 'video')).map((f) => relative(join(parent, 'video'), f));
    expect(files).toContain('index.html');
    expect(files).toContain('stats.json');
    expect(files).toContain('story.json');
    expect(files).toContain('styles.css');
    expect(files).toContain(join('compositions', 'receipt.html'));
  });

  it('refuses a non-empty folder it did not build, and touches nothing', async () => {
    const dir = outDir();
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'mine.txt'), 'mine');
    await expect(buildVideo({ story: yearStory(), stats: yearStats, outDir: dir })).rejects.toThrow(
      /not empty/,
    );
    expect(readdirSync(dir)).toEqual(['mine.txt']);
  });

  it('rebuilds a folder it built before', async () => {
    const dir = outDir();
    await buildVideo({ story: yearStory(), stats: yearStats, outDir: dir });
    writeFileSync(join(dir, 'compositions', 'stale.html'), 'old');
    await buildVideo({
      story: withScene(yearStory(), 'top3', { skip: true }),
      stats: yearStats,
      outDir: dir,
    });
    expect(existsSync(join(dir, 'compositions', 'stale.html'))).toBe(false);
    expect(existsSync(join(dir, 'compositions', 'top3.html'))).toBe(false);
  });

  it('refuses the template folder or a folder inside it', async () => {
    for (const dir of [TEMPLATE, join(TEMPLATE, 'out')]) {
      await expect(
        buildVideo({ story: yearStory(), stats: yearStats, outDir: dir }),
      ).rejects.toThrow(/template/);
    }
  });

  it('refuses a folder that contains the template', async () => {
    await expect(
      buildVideo({ story: yearStory(), stats: yearStats, outDir: SKILL_DIR }),
    ).rejects.toThrow(/contain the template/);
    expect(existsSync(join(SKILL_DIR, '.burnreceipt-video'))).toBe(false);
  });

  it('rejects an invalid story', async () => {
    const story = withScene(yearStory(), 'note', { line: 'We wrote 300 commits.' });
    const dir = outDir();
    await expect(buildVideo({ story, stats: yearStats, outDir: dir })).rejects.toThrow(/digits/);
    expect(existsSync(dir)).toBe(false);
  });
});

describe('template', () => {
  it('ships fonts identical to the repo fonts', () => {
    for (const f of readdirSync(FONTS)) {
      expect(
        readFileSync(join(TEMPLATE, 'assets', 'fonts', f)).equals(readFileSync(join(FONTS, f))),
      ).toBe(true);
    }
  });

  it('a scene taller than its stage grows down, never up over the header', () => {
    const css = read(TEMPLATE, 'styles.css');
    const stage = /\.br-stage \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(stage).toMatch(/justify-content: safe center;/);
  });

  it('uses the colors of src/render/theme.ts', () => {
    // Compared without case or spaces: the formatter writes #0d0b1a and rgba(255, 255, 255, 0.07).
    const squash = (v: string) => v.toLowerCase().replace(/\s+/g, '');
    const css = squash(read(TEMPLATE, 'styles.css'));
    const kebab = (k: string) => k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
    for (const [key, value] of Object.entries(COLORS)) {
      expect(css).toContain(`--${kebab(key)}:${squash(value)};`);
    }
    HEAT_COLORS.forEach((value, i) => {
      expect(css).toContain(`--heat-${i}:${squash(value)};`);
    });
  });

  it('has one composition per scene id', () => {
    expect(readdirSync(join(TEMPLATE, 'compositions')).sort()).toEqual(
      Object.keys(SCENE_SECONDS)
        .map((id) => `${id}.html`)
        .sort(),
    );
  });

  it('keeps the whole intro digits: a clipping slot has no tight tracking inside', () => {
    // .br-hero tracks at -0.05em: inside an overflow: hidden box that cuts each digit's right
    // edge (seen on the rendered 2026), so the slot moves the tracking to its margin.
    const css = read(join(TEMPLATE, 'compositions'), 'intro.html');
    const rule = (selector: string) =>
      new RegExp(`\\n\\s*${selector.replace('.', '\\.')} \\{([^}]*)\\}`).exec(css)?.[1] ?? '';
    expect(rule('.intro-slot')).toMatch(/overflow: hidden;/);
    expect(rule('.intro-slot')).toMatch(/letter-spacing: 0;/);
    expect(rule('.intro-slot')).toMatch(/margin-right: -0\.05em;/);
    expect(rule('#intro-hero')).not.toMatch(/overflow/);
  });

  it('has no network code', () => {
    const template = walk(TEMPLATE).filter((f) => /\.(m?js|html|css)$/.test(f));
    for (const f of [SCRIPT, join(SCRIPTS, 'validate-story.mjs'), ...template]) {
      const text = readFileSync(f, 'utf8');
      expect(text).not.toMatch(
        /fetch\(|XMLHttpRequest|WebSocket|node:(https?|net|dgram|tls|http2)/,
      );
    }
    // The scenes load nothing remote; only index.html loads GSAP, as `hyperframes init` does.
    for (const f of template) expect(readFileSync(f, 'utf8')).not.toMatch(/https?:\/\//);
  });
});

describe('CLI', () => {
  function files(story: unknown): { story: string; stats: string; cwd: string } {
    const cwd = tmpDir('br-cli-');
    writeFileSync(join(cwd, 'story.json'), JSON.stringify(story));
    writeFileSync(join(cwd, 'stats.json'), JSON.stringify(yearStats));
    return { story: join(cwd, 'story.json'), stats: join(cwd, 'stats.json'), cwd };
  }

  it('prints one JSON line and exits 0', () => {
    const f = files(yearStory());
    const out = execFileSync(process.execPath, [SCRIPT, f.story, f.stats, 'video'], {
      cwd: f.cwd,
      encoding: 'utf8',
    });
    expect(out.endsWith('\n')).toBe(true);
    expect(out.trim().split('\n')).toHaveLength(1);
    const printed = JSON.parse(out);
    expect(Object.keys(printed).sort()).toEqual(['dir', 'durationS']);
    expect(printed.durationS).toBe(45);
    // macOS prints /private/var for the /var temp folder: compare the real paths.
    expect(realpathSync(printed.dir)).toBe(realpathSync(join(f.cwd, 'video')));
  });

  it('exits 1 on an invalid story or a missing file', () => {
    const f = files(withScene(yearStory(), 'note', { line: 'We wrote 300 commits.' }));
    const bad = spawnSync(process.execPath, [SCRIPT, f.story, f.stats, 'video'], {
      cwd: f.cwd,
      encoding: 'utf8',
    });
    expect(bad.status).toBe(1);
    expect(bad.stderr).toMatch(/digits/);
    const missing = spawnSync(process.execPath, [SCRIPT, 'nope.json', f.stats, 'video'], {
      cwd: f.cwd,
      encoding: 'utf8',
    });
    expect(missing.status).toBe(1);
    expect(missing.stdout).toBe('');
  });

  it('exits 2 on wrong arguments', () => {
    for (const args of [[], ['a', 'b'], ['a', 'b', 'c', '--audio'], ['a', 'b', 'c', '--x']]) {
      const r = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
      expect(r.status).toBe(2);
      expect(r.stderr).toMatch(/^usage:/);
    }
  });
});
