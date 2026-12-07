/**
 * What: tests for the stats-cache.json reader (version 5 layout, drops and fallbacks).
 * Why: the file is Claude Code's own cache and may drift; the reader must never throw and must say what it skipped.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readStatsCache } from '../src/sources/stats-cache';
import { tmpDir } from './helpers/pipeline';

const FIXTURE = join(__dirname, 'fixtures', 'stats-cache.v5.json');
const base = (): Record<string, unknown> => JSON.parse(readFileSync(FIXTURE, 'utf8'));

function dirWith(content: string | Record<string, unknown>): string {
  const dir = tmpDir();
  writeFileSync(
    join(dir, 'stats-cache.json'),
    typeof content === 'string' ? content : JSON.stringify(content),
  );
  return dir;
}

describe('readStatsCache', () => {
  it('reads a v5 cache', async () => {
    const warnings: string[] = [];
    const cache = await readStatsCache(dirWith(readFileSync(FIXTURE, 'utf8')), warnings);
    expect(cache).not.toBeNull();
    expect(cache?.dailyActivity.length).toBe(3);
    expect(cache?.dailyModelTokens[1]?.tokensByModel['claude-haiku-5']).toBe(5000);
    expect(cache?.hourCounts.length).toBe(24);
    expect(cache?.modelUsage['claude-sonnet-5']?.outputTokens).toBe(2000);
    expect(cache?.totalSessions).toBe(6);
    expect(cache?.totalMessages).toBe(215);
    expect(cache?.longestSession?.duration).toBe(146000000);
    expect(cache?.lastComputedDate).toBe('2026-09-30');
    expect(warnings).toEqual([]);
  });

  it('keeps firstSessionDate as the full ISO string', async () => {
    const cache = await readStatsCache(dirWith(base()), []);
    expect(cache?.firstSessionDate).toBe('2026-08-11T17:01:44.666Z');
  });

  it('fills missing hours with 0', async () => {
    const cache = await readStatsCache(dirWith(base()), []);
    expect(cache?.hourCounts[6]).toBe(2);
    expect(cache?.hourCounts[9]).toBe(10);
    expect(cache?.hourCounts[0]).toBe(0);
    expect(cache?.hourCounts[12]).toBe(0);
    expect(cache?.hourCounts[23]).toBe(1);
  });

  it('ignores invalid hour keys and values', async () => {
    const raw = { ...base(), hourCounts: { '3': 5, '24': 9, '-1': 2, x: 1, '1.5': 4, '7': -1 } };
    const cache = await readStatsCache(dirWith(raw), []);
    expect(cache?.hourCounts.length).toBe(24);
    expect(cache?.hourCounts.reduce((a, b) => a + b, 0)).toBe(5);
    expect(cache?.hourCounts[3]).toBe(5);
  });

  it('does not expose costUSD or other extra modelUsage fields', async () => {
    const cache = await readStatsCache(dirWith(base()), []);
    expect(Object.keys(cache?.modelUsage['claude-sonnet-5'] ?? {}).sort()).toEqual([
      'cacheCreationInputTokens',
      'cacheReadInputTokens',
      'inputTokens',
      'outputTokens',
    ]);
  });

  describe('returns null and warns', () => {
    it('on a missing file', async () => {
      const warnings: string[] = [];
      expect(await readStatsCache(tmpDir(), warnings)).toBeNull();
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain('stats-cache.json');
    });

    it('on bad JSON', async () => {
      const warnings: string[] = [];
      expect(await readStatsCache(dirWith('{not json'), warnings)).toBeNull();
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain('stats-cache.json');
    });

    it('on version 4, naming the version', async () => {
      const warnings: string[] = [];
      expect(await readStatsCache(dirWith({ ...base(), version: 4 }), warnings)).toBeNull();
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain('stats-cache.json');
      expect(warnings[0]).toContain('version 4');
    });

    it('on a missing version, a non-object root, or broken structure', async () => {
      const { version: _v, ...noVersion } = base();
      const cases: (string | Record<string, unknown>)[] = [
        noVersion,
        '[1,2]',
        { ...base(), dailyActivity: {} },
        { ...base(), dailyModelTokens: 'x' },
        { ...base(), modelUsage: [] },
        { ...base(), hourCounts: [] },
        { ...base(), totalSessions: -1 },
        { ...base(), totalMessages: '5' },
      ];
      for (const c of cases) {
        const warnings: string[] = [];
        expect(await readStatsCache(dirWith(c), warnings)).toBeNull();
        expect(warnings).toHaveLength(1);
        expect(warnings[0]).toContain('stats-cache.json');
      }
    });

    it('never leaks the directory path', async () => {
      const dir = tmpDir();
      const warnings: string[] = [];
      await readStatsCache(dir, warnings);
      expect(warnings.join('\n')).not.toContain(dir);
    });
  });

  describe('drops malformed entries', () => {
    it('drops a dailyActivity entry with a bad count and warns once', async () => {
      const raw = base();
      const act = raw.dailyActivity as Record<string, unknown>[];
      act.push({ date: '2026-10-01', messageCount: 'x', sessionCount: 1, toolCallCount: 1 });
      const warnings: string[] = [];
      const cache = await readStatsCache(dirWith(raw), warnings);
      expect(cache?.dailyActivity.length).toBe(3);
      expect(warnings).toEqual(['stats-cache.json: 1 malformed entry skipped.']);
    });

    it('drops bad dates, token maps, token values and model usage; counts them together', async () => {
      const raw = base();
      (raw.dailyActivity as unknown[]).push({
        date: '11/08/2026',
        messageCount: 1,
        sessionCount: 1,
        toolCallCount: 1,
      });
      (raw.dailyModelTokens as unknown[]).push(
        { date: '2026-10-02', tokensByModel: 'x' },
        { date: 'nope', tokensByModel: {} },
        { date: '2026-10-03', tokensByModel: { good: 5, bad: -1, worse: 'x' } },
      );
      (raw.modelUsage as Record<string, unknown>).broken = { inputTokens: 1, outputTokens: 'x' };
      const warnings: string[] = [];
      const cache = await readStatsCache(dirWith(raw), warnings);
      expect(cache?.dailyActivity.length).toBe(3);
      expect(cache?.dailyModelTokens.length).toBe(3);
      expect(cache?.dailyModelTokens[2]?.tokensByModel).toEqual({ good: 5 });
      expect(Object.keys(cache?.modelUsage ?? {})).toEqual(['claude-sonnet-5']);
      expect(warnings).toEqual(['stats-cache.json: 6 malformed entries skipped.']);
    });
  });

  describe('optional fields fall back to null without warnings', () => {
    it('longestSession, firstSessionDate and lastComputedDate', async () => {
      const raw = base();
      raw.longestSession = {
        sessionId: 'a',
        timestamp: 'not a date',
        duration: 1,
        messageCount: 1,
      };
      raw.firstSessionDate = 'garbage';
      raw.lastComputedDate = 7;
      const warnings: string[] = [];
      const cache = await readStatsCache(dirWith(raw), warnings);
      expect(cache).not.toBeNull();
      expect(cache?.longestSession).toBeNull();
      expect(cache?.firstSessionDate).toBeNull();
      expect(cache?.lastComputedDate).toBeNull();
      expect(warnings).toEqual([]);
    });

    it('when absent', async () => {
      const { longestSession: _l, firstSessionDate: _f, lastComputedDate: _c, ...rest } = base();
      const cache = await readStatsCache(dirWith(rest), []);
      expect(cache?.longestSession).toBeNull();
      expect(cache?.firstSessionDate).toBeNull();
      expect(cache?.lastComputedDate).toBeNull();
    });
  });
});
