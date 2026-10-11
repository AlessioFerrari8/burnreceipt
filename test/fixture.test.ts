/**
 * What: checks that the synthetic fixture tree really contains every trap.
 * Why: Tasks 8, 9, 16 and 17 rely on these pitfalls being present; if the
 * generator silently dropped one, those tests would pass for the wrong reason.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PERIOD, TRUNCATED_TAIL, writeFixtureTree } from './helpers/fixture';

describe('fixture generator', () => {
  it('writes a fake ~/.claude with every tricky case', () => {
    const root = mkdtempSync(join(tmpdir(), 'br-fx-'));
    try {
      const fx = writeFixtureTree(root);
      const main = readFileSync(fx.mainFile);
      // raw U+2028 bytes (E2 80 A8) inside a JSON string, not escaped
      expect(main.includes(Buffer.from([0xe2, 0x80, 0xa8]))).toBe(true);
      // the live file ends mid-line, without a newline
      expect(main.toString('utf8').endsWith(TRUNCATED_TAIL)).toBe(true);
      expect(main.toString('utf8')).toContain('{not json');
      expect(readFileSync(fx.subagentFile, 'utf8')).toContain('"isSidechain":true');
      expect(statSync(fx.emptyFile).size).toBe(0);
      expect(statSync(fx.oldFile).mtimeMs).toBeLessThan(PERIOD.sinceMs);
      // files the tool must never open
      expect(existsSync(join(root, 'history.jsonl'))).toBe(true);
      expect(existsSync(join(root, '.credentials.json'))).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
