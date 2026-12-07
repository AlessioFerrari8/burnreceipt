export type SceneId =
  | 'intro'
  | 'hours'
  | 'map'
  | 'project'
  | 'top3'
  | 'wildest'
  | 'habits'
  | 'models'
  | 'persona'
  | 'note'
  | 'receipt';

export interface Story {
  version: 1;
  period: 'year' | 'month';
  lang: string;
  hiddenProjects: string[];
  scenes: { id: SceneId; title: string; line: string; skip?: boolean }[];
}

/** Scene ids of a yearly story, in canonical order. */
export const YEAR_SCENES: readonly SceneId[];
/** Scene ids of a monthly story, in canonical order. */
export const MONTH_SCENES: readonly SceneId[];

export function validateStory(
  story: unknown,
  stats: object,
): { ok: true } | { ok: false; errors: string[] };

/** Matches {{a.b.0.c}}; group 1 is the path. Global: reset lastIndex or use matchAll/replace. */
export const PLACEHOLDER: RegExp;
/** Walks own keys only (no __proto__/constructor/prototype); an index segment only on arrays. */
export function lookup(stats: unknown, path: string): unknown;
/** A finite number, a non-empty string, or {estimated: true, value: finite number}. */
export function printable(v: unknown): boolean;
