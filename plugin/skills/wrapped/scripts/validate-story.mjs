/**
 * What: checks a story.json written by the agent against the stats.json it was written from, and
 * lists every problem in one pass. As a script: `node validate-story.mjs story.json stats.json`.
 * Why: the story is the only free text in the video. Numbers must come from stats through
 * {{placeholders}}, never typed by the model, so a made-up "300 commits" cannot reach the render,
 * and the video template can build its timeline without guessing (spec §5.2, §5.3).
 * Zero dependencies and no network: only node: builtins, runs on Node 20+.
 */
import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const YEAR_SCENES = [
  'intro',
  'hours',
  'map',
  'project',
  'top3',
  'wildest',
  'habits',
  'models',
  'persona',
  'note',
  'receipt',
];
export const MONTH_SCENES = ['intro', 'hours', 'map', 'project', 'habits', 'persona', 'receipt'];

const NEVER_SKIPPED = ['intro', 'receipt'];
const ROOT_KEYS = ['version', 'period', 'lang', 'hiddenProjects', 'scenes'];
const SCENE_KEYS = ['id', 'title', 'line', 'skip'];
const MAX_LENGTH = { title: 40, line: 90 };
/** Width charged for each placeholder, whatever its value: "≈ 1.234,5 h" fits in 10. */
const PLACEHOLDER_WIDTH = 10;
const MAX_HIDDEN = 5;
const MAX_LANG = 35;

const SEGMENT = '(?:[A-Za-z_][A-Za-z0-9_]*|\\d+)';
export const PLACEHOLDER = new RegExp(`\\{\\{(${SEGMENT}(?:\\.${SEGMENT})*)\\}\\}`, 'g');
const FORBIDDEN = /[\p{Cc}\p{Zl}\p{Zp}\u202A-\u202E\u2066-\u2069]/u;
const DIGIT = /\p{N}/u;
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
/**
 * Project names at the root of a yearly export. The root is the recent window: these names are
 * not year.projects.top, the list the user confirmed and hiddenProjects is checked against.
 */
const RECENT_PROJECT_NAME = /^(?:projects\.top\.\d+\.name|sessions\.longest\.project)$/;

const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Walks own keys only; an index segment is valid only on an array. */
export function lookup(stats, path) {
  let cur = stats;
  for (const seg of path.split('.')) {
    if (/^\d+$/.test(seg)) {
      if (!Array.isArray(cur) || !Object.hasOwn(cur, seg)) return undefined;
    } else if (!isObject(cur) || UNSAFE_KEYS.has(seg) || !Object.hasOwn(cur, seg)) {
      return undefined;
    }
    cur = cur[seg];
  }
  return cur;
}

/** A value the video can print: a finite number, a non-empty string, or an estimated figure. */
export function printable(v) {
  if (typeof v === 'number') return Number.isFinite(v);
  if (typeof v === 'string') return v.length > 0;
  return isObject(v) && v.estimated === true && Number.isFinite(v.value);
}

function projectNames(stats, period) {
  const top = period === 'year' ? stats.year?.projects?.top : stats.projects?.top;
  if (!Array.isArray(top)) return null;
  return top.filter((p) => isObject(p) && typeof p.name === 'string').map((p) => p.name);
}

function checkText(label, field, text, stats, period, hidden, errors) {
  if (FORBIDDEN.test(text)) {
    errors.push(`${label}.${field}: control or bidi characters are not allowed`);
  }
  let placeholders = 0;
  for (const [whole, path] of text.matchAll(PLACEHOLDER)) {
    placeholders++;
    if (period === 'year' && RECENT_PROJECT_NAME.test(path)) {
      errors.push(
        `${label}.${field}: ${whole} is a project of the recent window; in a yearly story use {{year.projects.top.N.name}}`,
      );
      continue;
    }
    const value = lookup(stats, path);
    if (!printable(value)) {
      const why = value === undefined ? 'does not exist' : `is ${describe(value)}`;
      errors.push(
        `${label}.${field}: ${whole} ${why} in stats.json; use another key or skip the scene`,
      );
    }
  }
  const rest = text.replace(PLACEHOLDER, '');
  if (rest.includes('{{') || rest.includes('}}')) {
    errors.push(`${label}.${field}: malformed placeholder, write {{a.b.0.c}} without spaces`);
  }
  if (DIGIT.test(rest)) {
    errors.push(`${label}.${field}: digits outside {{…}}: "${text}"`);
  }
  const length = Array.from(rest).length + placeholders * PLACEHOLDER_WIDTH;
  if (length > MAX_LENGTH[field]) {
    errors.push(
      `${label}.${field}: too long (${length} > ${MAX_LENGTH[field]} characters, each {{…}} counts as ${PLACEHOLDER_WIDTH})`,
    );
  }
  const lower = rest.toLowerCase();
  for (const name of hidden) {
    if (name !== '' && lower.includes(name.toLowerCase())) {
      errors.push(`${label}.${field}: names hidden project "${name}"`);
    }
  }
}

function describe(v) {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'a list';
  if (typeof v === 'string') return 'an empty string';
  return typeof v === 'object' ? 'an object' : `a ${typeof v}`;
}

function checkLang(lang, errors) {
  if (typeof lang !== 'string' || lang.trim() === '' || lang.length > MAX_LANG) {
    errors.push(
      `lang: must be a language tag such as "en" or "it" (at most ${MAX_LANG} characters)`,
    );
    return;
  }
  try {
    Intl.getCanonicalLocales(lang);
  } catch {
    errors.push(`lang: "${lang}" is not a valid language tag`);
  }
}

function checkHidden(hidden, stats, period, errors) {
  if (!Array.isArray(hidden)) {
    errors.push('hiddenProjects: must be a list of project names (use [] for none)');
    return [];
  }
  if (hidden.length > MAX_HIDDEN) errors.push(`hiddenProjects: at most ${MAX_HIDDEN} names`);
  const names = projectNames(stats, period);
  const seen = new Set();
  const valid = [];
  for (const name of hidden) {
    if (typeof name !== 'string') {
      errors.push('hiddenProjects: every entry must be a string');
      continue;
    }
    if (seen.has(name)) {
      errors.push(`hiddenProjects: duplicate "${name}"`);
      continue;
    }
    seen.add(name);
    valid.push(name);
    if (names === null) {
      errors.push(`hiddenProjects: stats.json has no project names, so "${name}" cannot be hidden`);
    } else if (!names.includes(name)) {
      errors.push(`hiddenProjects: unknown project "${name}"`);
    }
  }
  return valid;
}

function checkScenes(scenes, period, stats, hidden, errors) {
  if (!Array.isArray(scenes)) {
    errors.push('scenes: must be a list');
    return;
  }
  const expected = period === 'month' ? MONTH_SCENES : YEAR_SCENES;
  const all = new Set([...YEAR_SCENES, ...MONTH_SCENES]);
  const seen = [];
  scenes.forEach((scene, i) => {
    if (!isObject(scene)) {
      errors.push(`scenes[${i}]: must be an object`);
      return;
    }
    const { id } = scene;
    let label = `scenes[${i}]`;
    if (typeof id !== 'string') {
      errors.push(`${label}.id: missing`);
    } else if (!expected.includes(id)) {
      const where = all.has(id) ? ` for ${period}` : '';
      errors.push(`${label}.id: unknown scene id${where}: "${id}"`);
    } else if (seen.includes(id)) {
      errors.push(`${id}: duplicate scene`);
      return;
    } else {
      seen.push(id);
      label = id;
    }
    for (const key of Object.keys(scene)) {
      if (!SCENE_KEYS.includes(key)) errors.push(`${label}.${key}: unknown key`);
    }
    if ('skip' in scene && typeof scene.skip !== 'boolean') {
      errors.push(`${label}.skip: must be true or false`);
    }
    if (scene.skip === true) {
      if (NEVER_SKIPPED.includes(id)) errors.push(`${id}.skip: ${id} can never be skipped`);
      for (const field of ['title', 'line']) {
        if (field in scene && typeof scene[field] !== 'string') {
          errors.push(`${label}.${field}: must be a string`);
        }
      }
      return;
    }
    for (const field of ['title', 'line']) {
      const text = scene[field];
      if (typeof text !== 'string') {
        errors.push(`${label}.${field}: must be a string`);
        continue;
      }
      if (field === 'title' && text.trim() === '') {
        errors.push(`${label}.title: must not be empty`);
      }
      checkText(label, field, text, stats, period, hidden, errors);
    }
  });
  const missing = expected.filter((id) => !seen.includes(id));
  if (missing.length > 0) errors.push(`scenes: missing ${missing.join(', ')}`);
  const order = expected.filter((id) => seen.includes(id));
  if (seen.some((id, i) => id !== order[i])) {
    errors.push(`scenes: wrong order, expected ${expected.join(', ')}`);
  }
}

/**
 * Never throws. Collects every error so the agent can fix them in one round.
 * @param {unknown} story
 * @param {object} stats
 */
export function validateStory(story, stats) {
  if (!isObject(story)) return { ok: false, errors: ['story: must be a JSON object'] };
  if (!isObject(stats)) return { ok: false, errors: ['stats: must be a JSON object'] };
  const errors = [];
  for (const key of Object.keys(story)) {
    if (!ROOT_KEYS.includes(key)) errors.push(`${key}: unknown key`);
  }
  if (story.version !== 1) errors.push('version: must be 1');
  const statsPeriod = isObject(stats.year) ? 'year' : 'month';
  if (story.period !== 'year' && story.period !== 'month') {
    errors.push('period: must be "year" or "month"');
  } else if (story.period !== statsPeriod) {
    errors.push(
      `period: story is "${story.period}" but stats.json is a ${statsPeriod === 'year' ? '--year' : '--month'} export`,
    );
  }
  checkLang(story.lang, errors);
  const hidden = checkHidden(story.hiddenProjects, stats, statsPeriod, errors);
  checkScenes(story.scenes, statsPeriod, stats, hidden, errors);
  return errors.length === 0 ? { ok: true } : { ok: false, errors };
}

function readJson(file) {
  try {
    return { value: JSON.parse(readFileSync(file, 'utf8')) };
  } catch (e) {
    const what = e instanceof SyntaxError ? 'invalid JSON' : 'cannot read';
    return { error: `${file}: ${what} (${e instanceof Error ? e.message : String(e)})` };
  }
}

function cli(args) {
  if (args.length !== 2) {
    process.stderr.write('usage: node validate-story.mjs <story.json> <stats.json>\n');
    return 2;
  }
  const [story, stats] = args.map(readJson);
  const readErrors = [story.error, stats.error].filter(Boolean);
  const result =
    readErrors.length > 0
      ? { ok: false, errors: readErrors }
      : validateStory(story.value, stats.value);
  if (result.ok) {
    process.stdout.write('ok\n');
    return 0;
  }
  process.stderr.write(`${result.errors.join('\n')}\n`);
  return 1;
}

/**
 * Node loads the main module by its real path, so argv[1] is compared after resolving symlinks:
 * a symlinked skill folder (dotfiles, /home -> /var/home, /tmp -> /private/tmp) must still validate.
 */
function isMain() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMain()) {
  process.exitCode = cli(process.argv.slice(2));
}
