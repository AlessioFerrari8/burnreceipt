/**
 * What: tests for the fixed habit vocabulary and the code-extension list.
 * Why: these counters look at prompt text, so they must match only the fixed
 * words (spec §7 stat 11), handle real-world typing (case, punctuation, curly
 * apostrophes) and return counts only, never text.
 */
import { describe, expect, it } from 'vitest';
import {
  countAssistantPhrases,
  countPromptHabits,
  countWords,
  isCodeExt,
  normalizePrompt,
  startsWithHarnessMarkup,
} from '../src/vocab';

describe('vocab', () => {
  it('normalizes case, spaces and trailing punctuation', () => {
    expect(normalizePrompt('  Continue!!  ')).toBe('continue');
    expect(normalizePrompt('Go   ahead.')).toBe('go ahead');
    expect(normalizePrompt('ok…')).toBe('ok');
    expect(normalizePrompt('')).toBe('');
  });

  it('counts whole-prompt continue/yes only when the whole prompt matches', () => {
    expect(countPromptHabits('continue')).toEqual({ continue: 1 });
    expect(countPromptHabits('Keep going.')).toEqual({ continue: 1 });
    expect(countPromptHabits('LGTM')).toEqual({ yes: 1 });
    expect(countPromptHabits('yes but change the test')).toEqual({});
    expect(countPromptHabits('')).toEqual({});
  });

  it('counts please and thanks as whole words, every occurrence', () => {
    expect(countPromptHabits('please fix it, thanks. Thank you!')).toEqual({
      please: 1,
      thanks: 2,
    });
    expect(countPromptHabits('pleased to see thanksgiving')).toEqual({});
    expect(countPromptHabits('PLEASE please')).toEqual({ please: 2 });
  });

  it('returns only counter keys, never text', () => {
    const out = countPromptHabits('Secret project X, please continue thanks');
    for (const [key, value] of Object.entries(out)) {
      expect(['continue', 'yes', 'please', 'thanks']).toContain(key);
      expect(typeof value).toBe('number');
    }
  });

  it("counts you're absolutely right with straight and curly apostrophes", () => {
    expect(countAssistantPhrases("You're absolutely right! you’re absolutely right.")).toEqual({
      absolutelyRight: 2,
    });
    expect(countAssistantPhrases('You are right')).toEqual({});
    expect(countAssistantPhrases('')).toEqual({});
  });

  it('counts words', () => {
    expect(countWords('')).toBe(0);
    expect(countWords('   ')).toBe(0);
    expect(countWords('  fix   the bug ')).toBe(3);
    expect(countWords('a\nb\tc')).toBe(3);
  });

  it('detects harness markup', () => {
    expect(startsWithHarnessMarkup('<command-name>/clear</command-name>')).toBe(true);
    expect(startsWithHarnessMarkup('<local-command-stdout>x')).toBe(true);
    expect(startsWithHarnessMarkup('  [Request interrupted by user]')).toBe(true);
    expect(startsWithHarnessMarkup('fix <command-name> parsing')).toBe(false);
    expect(startsWithHarnessMarkup('')).toBe(false);
  });

  it('knows code extensions and excludes docs/config', () => {
    expect(isCodeExt('ts')).toBe(true);
    expect(isCodeExt('PY')).toBe(true);
    expect(isCodeExt('md')).toBe(false);
    expect(isCodeExt('json')).toBe(false);
    expect(isCodeExt('')).toBe(false);
  });
});
