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
