/**
 * What: small helpers shared by integration tests (options, reading the fixture tree, temp folders).
 * Why: keeps each test file focused on what it checks.
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { claudeCode } from '../../src/adapters/claude-code';
import { DEFAULT_IDLE_MS } from '../../src/constants';
import { PRICES } from '../../src/prices';
import type { Event, Options, SourceStats } from '../../src/types';
import { PERIOD } from './fixture';

export function tmpDir(prefix = 'br-'): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

export function testOptions(o: Partial<Options> = {}): Options {
  return {
    sinceMs: PERIOD.sinceMs,
    untilMs: PERIOD.untilMs,
    idleMs: DEFAULT_IDLE_MS,
    tz: 'UTC',
    includeNames: false,
    prices: PRICES,
    demo: false,
    ...o,
  };
}

export async function readEvents(
  configDir: string,
  sinceMs = PERIOD.sinceMs,
): Promise<{ events: Event[]; stats: SourceStats }> {
  const stats: SourceStats = { files: 0, lines: 0, skippedLines: 0, bytes: 0 };
  const events: Event[] = [];
  for (const file of await claudeCode.discover({ configDir, sinceMs })) {
    for await (const e of claudeCode.read(file, stats)) events.push(e);
  }
  return { events, stats };
}
