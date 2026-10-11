/**
 * What: the fixed word lists behind the habit counters and the code-file list.
 * Why: we only ever count words from these lists, never arbitrary phrases
 * (spec §7 stat 11). Keeping them in one small file lets any user inspect
 * exactly what is counted. Functions return counts/booleans, never text.
 */
import type { Counters } from './types';

/** Whole-prompt matches after normalizePrompt(). */
export const CONTINUE_PROMPTS = new Set(['continue', 'go on', 'keep going', 'proceed', 'next']);
export const YES_PROMPTS = new Set(['yes', 'y', 'ok', 'okay', 'sure', 'do it', 'go ahead', 'lgtm']);

/** User lines starting with these are written by Claude Code itself, not typed (research 01 §3.5). */
export const INTERRUPT_PREFIX = '[Request interrupted';
export const HARNESS_PREFIXES = [
  '<task-notification>',
  '<local-command-',
  '<command-name>',
  '<bash-input>',
  INTERRUPT_PREFIX,
];

/** Extensions that count as "languages". Docs and config (.md, .json, .yml) are left out on purpose. */
export const CODE_EXTENSIONS = new Set([
  'ts',
  'tsx',
  'js',
  'jsx',
  'mjs',
  'cjs',
  'py',
  'java',
  'kt',
  'go',
  'rs',
  'c',
  'h',
  'cpp',
  'cc',
  'hpp',
  'cs',
  'rb',
  'php',
  'swift',
  'scala',
  'sh',
  'bash',
  'zsh',
  'ps1',
  'sql',
  'html',
  'css',
  'scss',
  'vue',
  'svelte',
  'dart',
  'lua',
  'r',
  'ino',
  'zig',
  'ex',
  'exs',
  'hs',
  'clj',
  'pl',
]);

const PLEASE = /\bplease\b/gi;
const THANKS = /\bthanks\b|\bthank you\b/gi;
/** Straight (') and curly (’, U+2019, macOS/phone autocorrect) apostrophes. */
const ABSOLUTELY_RIGHT = /you['’]re absolutely right/gi;
/** Trailing punctuation people add to one-word prompts; … (U+2026) is what autocorrect makes of "...". */
const TRAILING_PUNCT = /[.!?,;:…]+$/;

export function normalizePrompt(text: string): string {
  return text.toLowerCase().replace(/\s+/g, ' ').trim().replace(TRAILING_PUNCT, '').trim();
}

export function countPromptHabits(text: string): Counters {
  const out: Counters = {};
  const norm = normalizePrompt(text);
  if (CONTINUE_PROMPTS.has(norm)) out.continue = 1;
  if (YES_PROMPTS.has(norm)) out.yes = 1;
  const please = text.match(PLEASE)?.length ?? 0;
  if (please > 0) out.please = please;
  const thanks = text.match(THANKS)?.length ?? 0;
  if (thanks > 0) out.thanks = thanks;
  return out;
}

export function countAssistantPhrases(text: string): Counters {
  const n = text.match(ABSOLUTELY_RIGHT)?.length ?? 0;
  return n > 0 ? { absolutelyRight: n } : {};
}

export function countWords(text: string): number {
  const t = text.trim();
  return t === '' ? 0 : t.split(/\s+/).length;
}

export function startsWithHarnessMarkup(text: string): boolean {
  const t = text.trimStart();
  return HARNESS_PREFIXES.some((prefix) => t.startsWith(prefix));
}

/** Lowercased so `App.TS` and `app.ts` count as the same language. */
export function isCodeExt(ext: string): boolean {
  return CODE_EXTENSIONS.has(ext.toLowerCase());
}
