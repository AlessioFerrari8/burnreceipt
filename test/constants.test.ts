import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { APP_NAME, PACKAGE_NAME, VERSION } from '../src/constants';
import { COUNTER_IDS } from '../src/types';
import { sampleWrapped, zeroWrapped } from './helpers/sample-wrapped';

function listFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? listFiles(full) : [full];
  });
}

describe('constants', () => {
  it('VERSION, PACKAGE_NAME and the APP_NAME command match package.json', () => {
    const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
    expect(VERSION).toBe(pkg.version);
    expect(pkg.name).toBe(PACKAGE_NAME);
    expect(Object.keys(pkg.bin)).toEqual([APP_NAME]);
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

  it('nonFinitePaths reports every NaN/Infinity with its path', () => {
    const bad = { a: 1, b: { c: Number.NaN }, d: [0, Number.POSITIVE_INFINITY], e: null, f: 'x' };
    expect(nonFinitePaths(bad)).toEqual(['$.b.c', '$.d[1]']);
  });

  it('sample Wrapped objects contain only finite numbers', () => {
    for (const w of [sampleWrapped(), zeroWrapped()]) {
      // JSON.stringify would silently turn NaN/Infinity into null, so walk the object instead.
      expect(nonFinitePaths(w)).toEqual([]);
      expect(w.period.firstEventMs).not.toBeNull();
    }
  });
});

/** Paths of every number in `value` that is NaN or +-Infinity. */
function nonFinitePaths(value: unknown, path = '$'): string[] {
  if (typeof value === 'number') return Number.isFinite(value) ? [] : [path];
  if (Array.isArray(value)) return value.flatMap((v, i) => nonFinitePaths(v, `${path}[${i}]`));
  if (value !== null && typeof value === 'object') {
    return Object.entries(value).flatMap(([k, v]) => nonFinitePaths(v, `${path}.${k}`));
  }
  return [];
}
