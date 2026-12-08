import { execFileSync } from 'node:child_process';
import { readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  MONTH_SCENES,
  type Story,
  validateStory,
  YEAR_SCENES,
} from '../../plugin/skills/wrapped/scripts/validate-story.mjs';
import { type Io, main } from '../../src/cli';
import { writeFixtureTree, writeYearSources } from '../helpers/fixture';
import { tmpDir } from '../helpers/pipeline';

const SKILL_DIR = fileURLToPath(new URL('../../plugin/skills/wrapped/', import.meta.url));
const SCRIPT = join(SKILL_DIR, 'scripts', 'validate-story.mjs');
const NOW = Date.parse('2026-10-11T12:00:00Z');

async function runJson(args: string[]): Promise<Record<string, unknown>> {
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

let yearStats: Record<string, unknown>;
let monthStats: Record<string, unknown>;

beforeAll(async () => {
  const root = tmpDir('br-claude-');
  writeFixtureTree(root);
  writeYearSources(root);
  yearStats = await runJson(['--year', '2026', '--json', '--include-names', '--claude-dir', root]);
  monthStats = await runJson(['--demo', '--json', '--include-names']);
});

function exampleStory(): Story {
  return JSON.parse(readFileSync(join(SKILL_DIR, 'story.example.json'), 'utf8'));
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

function errorsOf(story: unknown, stats: unknown = yearStats): string[] {
  const r = validateStory(story, stats as object);
  return r.ok ? [] : r.errors;
}

function withScene(story: Story, id: string, patch: Record<string, unknown>): Story {
  return {
    ...story,
    scenes: story.scenes.map((s) => (s.id === id ? { ...s, ...patch } : s)),
  };
}

describe('validateStory', () => {
  it('accepts the example story against the fixture year stats', () => {
    const story = exampleStory();
    expect(story.scenes.map((s) => s.id)).toEqual(YEAR_SCENES);
    expect(story.scenes.some((s) => s.skip)).toBe(false);
    expect(validateStory(story, yearStats)).toEqual({ ok: true });
  });

  it('accepts the demo story against --demo --year 2026, all scenes on, no digits', async () => {
    const story: Story = JSON.parse(readFileSync(join(SKILL_DIR, 'story.demo.json'), 'utf8'));
    expect(story).toMatchObject({ period: 'year', lang: 'en', hiddenProjects: [] });
    expect(story.scenes.map((s) => s.id)).toEqual(YEAR_SCENES);
    expect(story.scenes.some((s) => s.skip)).toBe(false);
    // It must say in words that the numbers are sample data: the video has no DEMO mark.
    expect(JSON.stringify(story)).toMatch(/sample data|demo data|made-up/i);
    const demoYear = await runJson(['--demo', '--year', '2026', '--json', '--include-names']);
    expect(validateStory(story, demoYear)).toEqual({ ok: true });
  });

  it('accepts a month story against the demo month stats', () => {
    expect(MONTH_SCENES).toEqual([
      'intro',
      'hours',
      'map',
      'project',
      'habits',
      'persona',
      'receipt',
    ]);
    expect(validateStory(monthStory(), monthStats)).toEqual({ ok: true });
  });

  it('rejects unknown scene ids and duplicates', () => {
    const base = exampleStory();
    const unknown = { ...base, scenes: [...base.scenes] };
    unknown.scenes[1] = { ...unknown.scenes[1], id: 'bogus' as never };
    expect(errorsOf(unknown).some((e) => e.startsWith('scenes[1].id: unknown scene id'))).toBe(
      true,
    );

    const dup = {
      ...base,
      scenes: [...base.scenes.slice(0, 2), base.scenes[1], ...base.scenes.slice(2)],
    };
    expect(errorsOf(dup)).toContain('hours: duplicate scene');
  });

  it('rejects title > 40 or line > 90 chars', () => {
    const story = withScene(exampleStory(), 'note', {
      title: 'x'.repeat(41),
      line: 'y'.repeat(91),
    });
    const errors = errorsOf(story);
    expect(errors.some((e) => e.startsWith('note.title: too long'))).toBe(true);
    expect(errors.some((e) => e.startsWith('note.line: too long'))).toBe(true);
    // A placeholder counts as 10 code points whatever its value.
    const ok = withScene(exampleStory(), 'note', { title: `${'x'.repeat(30)}{{year.year}}` });
    expect(errorsOf(ok)).toEqual([]);
    const over = withScene(exampleStory(), 'note', { title: `${'x'.repeat(31)}{{year.year}}` });
    expect(errorsOf(over).some((e) => e.startsWith('note.title: too long'))).toBe(true);
    // Code points, not UTF-16 units: 40 emoji fit.
    expect(errorsOf(withScene(exampleStory(), 'note', { title: '🔥'.repeat(40) }))).toEqual([]);
  });

  it('rejects digits outside placeholders', () => {
    const story = withScene(exampleStory(), 'wildest', { line: '300 commit' });
    expect(errorsOf(story)).toContain('wildest.line: digits outside {{…}}: "300 commit"');
    const fullWidth = withScene(exampleStory(), 'intro', { title: 'Your ２０２６' });
    expect(errorsOf(fullWidth).some((e) => e.startsWith('intro.title: digits outside'))).toBe(true);
  });

  it('rejects placeholders that do not resolve in stats', () => {
    const story = withScene(exampleStory(), 'hours', { line: 'So many {{year.nope}}.' });
    expect(
      errorsOf(story).some((e) => e.startsWith('hours.line:') && e.includes('{{year.nope}}')),
    ).toBe(true);
  });

  it('rejects placeholders to null, objects, arrays and booleans', () => {
    const stats = {
      ...yearStats,
      year: { ...(yearStats.year as object), cost: { recentUsd: null }, flag: true },
    };
    for (const path of [
      'year.cost.recentUsd',
      'year.cost',
      'year.dayPrompts',
      'year.weekdayPrompts',
      'year.flag',
    ]) {
      const story = withScene(exampleStory(), 'note', { line: `{{${path}}}` });
      expect(errorsOf(story, stats).some((e) => e.includes(`{{${path}}}`))).toBe(true);
    }
    // Estimated hours resolve as a whole.
    expect(errorsOf(withScene(exampleStory(), 'note', { line: '{{year.activeHours}}' }))).toEqual(
      [],
    );
  });

  it('rejects placeholders through the prototype chain or bad indexes', () => {
    for (const path of [
      'year.__proto__',
      'year.constructor.name',
      'year.projects.top.length',
      'year.projects.top.5.name',
      'year.0',
    ]) {
      const story = withScene(exampleStory(), 'note', { line: `{{${path}}}` });
      expect(errorsOf(story).some((e) => e.includes(`{{${path}}}`))).toBe(true);
    }
  });

  it('rejects malformed placeholders', () => {
    for (const line of ['{{ year.year }}', '{{year.year}', 'a }} b', '{{}}']) {
      const story = withScene(exampleStory(), 'note', { line });
      expect(errorsOf(story).some((e) => e.startsWith('note.line: malformed placeholder'))).toBe(
        true,
      );
    }
    expect(errorsOf(withScene(exampleStory(), 'note', { line: 'braces {like} this' }))).toEqual([]);
  });

  it('rejects control and bidi characters', () => {
    for (const bad of ['a\nb', 'a\u202eb', 'a\u2028b', 'a\u2067b']) {
      const story = withScene(exampleStory(), 'note', { line: bad });
      expect(errorsOf(story).some((e) => e.startsWith('note.line: control'))).toBe(true);
    }
    expect(
      errorsOf(withScene(exampleStory(), 'note', { line: '\u{1F469}\u200d\u{1F4BB} done' })),
    ).toEqual([]);
  });

  it('requires intro and receipt, never skipped', () => {
    const base = exampleStory();
    const noIntro = { ...base, scenes: base.scenes.filter((s) => s.id !== 'intro') };
    expect(errorsOf(noIntro)).toContain('scenes: missing intro');
    expect(errorsOf(withScene(base, 'receipt', { skip: true }))).toContain(
      'receipt.skip: receipt can never be skipped',
    );
    expect(errorsOf(withScene(base, 'intro', { skip: true }))).toContain(
      'intro.skip: intro can never be skipped',
    );
  });

  it('lists every missing scene and rejects the wrong order', () => {
    const base = exampleStory();
    const missing = {
      ...base,
      scenes: base.scenes.filter((s) => s.id !== 'map' && s.id !== 'note'),
    };
    expect(errorsOf(missing)).toContain('scenes: missing map, note');
    const swapped = { ...base, scenes: [...base.scenes] };
    [swapped.scenes[1], swapped.scenes[2]] = [swapped.scenes[2], swapped.scenes[1]];
    expect(errorsOf(swapped).some((e) => e.startsWith('scenes: wrong order'))).toBe(true);
  });

  it('rejects a year-only scene in a month story', () => {
    const story = monthStory();
    story.scenes.splice(4, 0, { id: 'top3', title: 'Top', line: '' });
    expect(errorsOf(story, monthStats)).toContain(
      'scenes[4].id: unknown scene id for month: "top3"',
    );
  });

  it('skips a scene with skip: true without checking its text', () => {
    const story = withScene(exampleStory(), 'models', {
      skip: true,
      title: '{{year.nope}}',
      line: '42',
    });
    expect(errorsOf(story)).toEqual([]);
    const noText = {
      ...exampleStory(),
      scenes: exampleStory().scenes.map((s) => (s.id === 'models' ? { id: s.id, skip: true } : s)),
    };
    expect(errorsOf(noText)).toEqual([]);
    expect(errorsOf(withScene(exampleStory(), 'models', { skip: 'yes' }))).toContain(
      'models.skip: must be true or false',
    );
    expect(errorsOf(withScene(exampleStory(), 'models', { skip: true, line: 3 }))).toContain(
      'models.line: must be a string',
    );
  });

  it('rejects unknown keys at the root and in scenes', () => {
    const story = { ...withScene(exampleStory(), 'map', { skiped: true }), extra: 1 };
    const errors = errorsOf(story);
    expect(errors).toContain('extra: unknown key');
    expect(errors).toContain('map.skiped: unknown key');
  });

  it('checks version, lang and an empty title', () => {
    const story = {
      ...withScene(exampleStory(), 'note', { title: '   ' }),
      version: 2,
      lang: 'not a locale!',
    };
    const errors = errorsOf(story);
    expect(errors).toContain('version: must be 1');
    expect(errors.some((e) => e.startsWith('lang:'))).toBe(true);
    expect(errors).toContain('note.title: must not be empty');
  });

  it('rejects a period that does not match the stats', () => {
    expect(errorsOf(exampleStory(), monthStats).some((e) => e.startsWith('period:'))).toBe(true);
    expect(errorsOf(monthStory(), yearStats).some((e) => e.startsWith('period:'))).toBe(true);
  });

  it('checks hiddenProjects against the stats and the text', () => {
    const unknown = { ...exampleStory(), hiddenProjects: ['secret-client-acmee'] };
    expect(errorsOf(unknown)).toContain('hiddenProjects: unknown project "secret-client-acmee"');

    const leaked = withScene(
      { ...exampleStory(), hiddenProjects: ['secret-client-acme'] },
      'note',
      { line: 'Most of it went into Secret-Client-ACME.' },
    );
    expect(errorsOf(leaked)).toContain('note.line: names hidden project "secret-client-acme"');

    // A placeholder that points at a hidden name is fine: the video aliases it.
    const viaKey = { ...exampleStory(), hiddenProjects: ['secret-client-acme'] };
    expect(errorsOf(viaKey)).toEqual([]);

    const dup = { ...monthStory(), hiddenProjects: ['demo-app', 'demo-app'] };
    expect(errorsOf(dup, monthStats)).toContain('hiddenProjects: duplicate "demo-app"');
  });

  it('a yearly story names projects only through year.projects.top', () => {
    // The root keys of a yearly export are the recent window: its project names are not the
    // list the user confirmed, so hiddenProjects is not checked against them.
    const yearRoot = yearStats as { projects: { top: unknown[] }; sessions: { longest: unknown } };
    expect(yearRoot.projects.top.length).toBeGreaterThan(0);
    expect(yearRoot.sessions.longest).not.toBeNull();
    for (const path of ['projects.top.0.name', 'projects.top.1.name', 'sessions.longest.project']) {
      const story = withScene(exampleStory(), 'note', { line: `Most of it: {{${path}}}.` });
      expect(errorsOf(story)).toEqual([
        `note.line: {{${path}}} is a project of the recent window; in a yearly story use {{year.projects.top.N.name}}`,
      ]);
    }
    // Numbers of the root keys stay allowed, and a monthly story names projects from the root.
    const count = withScene(exampleStory(), 'note', { line: 'Lately {{projects.count}}.' });
    expect(errorsOf(count)).toEqual([]);
    expect(errorsOf(monthStory(), monthStats)).toEqual([]);
  });

  it('never throws on garbage and collects every error', () => {
    expect(validateStory(null, yearStats)).toEqual({
      ok: false,
      errors: ['story: must be a JSON object'],
    });
    expect(validateStory(exampleStory(), 'x' as never).ok).toBe(false);
    expect(validateStory({ scenes: 'no' }, yearStats).ok).toBe(false);
    const story = withScene(withScene(exampleStory(), 'hours', { line: '1' }), 'habits', {
      line: '2',
    });
    expect(errorsOf(story)).toHaveLength(2);
  });
});

describe('validate-story.mjs CLI', () => {
  function files(story: unknown): [string, string] {
    const dir = tmpDir('br-story-');
    const storyPath = join(dir, 'story.json');
    const statsPath = join(dir, 'stats.json');
    writeFileSync(storyPath, JSON.stringify(story));
    writeFileSync(statsPath, JSON.stringify(yearStats));
    return [storyPath, statsPath];
  }

  function run(
    args: string[],
    script = SCRIPT,
  ): { status: number; stdout: string; stderr: string } {
    try {
      const stdout = execFileSync(process.execPath, [script, ...args], {
        encoding: 'utf8',
        stdio: 'pipe',
      });
      return { status: 0, stdout, stderr: '' };
    } catch (e) {
      const err = e as { status: number; stdout: string; stderr: string };
      return { status: err.status, stdout: err.stdout, stderr: err.stderr };
    }
  }

  it('prints ok and exits 0 for a valid story', () => {
    expect(run(files(exampleStory()))).toEqual({ status: 0, stdout: 'ok\n', stderr: '' });
  });

  it('prints one error per line on stderr and exits 1 for an invalid story', () => {
    const r = run(files(withScene(exampleStory(), 'wildest', { line: '300 commit' })));
    expect(r.status).toBe(1);
    expect(r.stdout).toBe('');
    expect(r.stderr).toBe('wildest.line: digits outside {{…}}: "300 commit"\n');
  });

  it('exits 1 naming the file when it is not valid JSON', () => {
    const [storyPath, statsPath] = files(exampleStory());
    writeFileSync(storyPath, '{ nope');
    const r = run([storyPath, statsPath]);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain(storyPath);
  });

  it('still validates when the script path goes through a symlink', () => {
    const link = join(tmpDir('br-link-'), 'scripts');
    symlinkSync(join(SKILL_DIR, 'scripts'), link, 'junction');
    const r = run(
      files(withScene(exampleStory(), 'wildest', { line: '300 commit' })),
      join(link, 'validate-story.mjs'),
    );
    expect(r.status).toBe(1);
    expect(r.stderr).toBe('wildest.line: digits outside {{…}}: "300 commit"\n');
  });

  it('exits 2 with usage on wrong arguments', () => {
    const r = run(['only-one.json']);
    expect(r.status).toBe(2);
    expect(r.stderr).toMatch(/^usage: /);
  });
});
