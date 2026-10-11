import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { APP_NAME, VERSION } from '../src/constants';
import { COUNTER_IDS } from '../src/types';
import { sampleWrapped, zeroWrapped } from './helpers/sample-wrapped';

function listFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? listFiles(full) : [full];
  });
}

describe('constants', () => {
  it('VERSION and APP_NAME match package.json', () => {
    const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
    expect(VERSION).toBe(pkg.version);
    expect(pkg.name).toBe(APP_NAME);
  });

  it('the app name appears in src/ only inside constants.ts (spec §3: renaming is a one-file change)', () => {
    const offenders = listFiles('src')
      .filter((f) => !f.endsWith('constants.ts'))
      .filter((f) => readFileSync(f, 'utf8').toLowerCase().includes(APP_NAME.toLowerCase()));
    expect(offenders).toEqual([]);
  });

  it('lists every counter id once', () => {
    expect(new Set(COUNTER_IDS).size).toBe(6);
  });

  it('sample Wrapped objects are JSON-serializable without NaN', () => {
    for (const w of [sampleWrapped(), zeroWrapped()]) {
      const json = JSON.stringify(w);
      expect(json).not.toContain('NaN');
      expect(json).not.toContain('null,"retentionLimited"'); // firstEventMs is set in both samples
    }
  });
});
