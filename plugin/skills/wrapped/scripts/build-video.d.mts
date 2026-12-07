import type { SceneId, Story } from './validate-story.mjs';

/** Seconds per scene of a yearly video: 45 s with every scene. */
export const SCENE_SECONDS: Record<SceneId, number>;
/** Seconds per scene of a monthly video: 23 s with every scene. */
export const SCENE_SECONDS_MONTH: Partial<Record<SceneId, number>>;

/** The supported Intl locale for a language tag; an unsupported tag gives "en". */
export function resolveLocale(lang: string): string;

/** The text a {{path}} placeholder becomes in the video. Throws when the value is not printable. */
export function formatValue(path: string, stats: object, lang: string): string;

export function buildVideo(opts: {
  story: Story;
  stats: object;
  outDir: string;
  audio?: string;
}): Promise<{ dir: string; durationS: number }>;
