import {
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isUserError } from '../src/errors';
import { openCommand } from '../src/open';
import { writeOutputs } from '../src/output';
import { tmpDir } from './helpers/pipeline';

describe('writeOutputs', () => {
  it('writes all files and returns their paths', async () => {
    const dir = join(tmpDir(), 'out');
    const paths = await writeOutputs(dir, [
      { name: 'a.txt', data: 'hello' },
      { name: 'b.bin', data: new Uint8Array([1, 2]) },
    ]);
    expect(paths).toEqual([join(dir, 'a.txt'), join(dir, 'b.bin')]);
    expect(readFileSync(join(dir, 'a.txt'), 'utf8')).toBe('hello');
    expect(readdirSync(dir).sort()).toEqual(['a.txt', 'b.bin']); // no temp files left
  });

  it('replaces files from a previous run', async () => {
    const dir = tmpDir();
    await writeOutputs(dir, [{ name: 'a.txt', data: 'old' }]);
    await writeOutputs(dir, [{ name: 'a.txt', data: 'new' }]);
    expect(readFileSync(join(dir, 'a.txt'), 'utf8')).toBe('new');
  });

  it('writes nothing and throws a user error when the folder cannot be created', async () => {
    const file = join(tmpDir(), 'not-a-dir');
    writeFileSync(file, 'x');
    let error: unknown;
    try {
      await writeOutputs(join(file, 'out'), [{ name: 'a.txt', data: 'x' }]);
    } catch (err) {
      error = err;
    }
    expect(isUserError(error)).toBe(true);
    expect((error as Error).message).toMatch(/Cannot write/);
    expect(existsSync(join(file, 'out'))).toBe(false);
  });
});

describe('openCommand', () => {
  // Deviation from the brief (review Task 16): not `cmd /c start`, whose parser runs `& | ^ %` in the path.
  it('uses open on macOS, xdg-open on Linux, explorer.exe on win32 (no cmd)', () => {
    expect(openCommand('/x/r.png', 'darwin')).toEqual(['open', ['/x/r.png']]);
    expect(openCommand('/x/r.png', 'linux')).toEqual(['xdg-open', ['/x/r.png']]);
    expect(openCommand('C:\\x&calc\\r.png', 'win32')).toEqual([
      'explorer.exe',
      ['C:\\x&calc\\r.png'],
    ]);
  });
});

describe('writeOutputs safety', () => {
  it('does not follow a symlink planted at a temporary file name', async () => {
    const dir = tmpDir();
    const target = join(tmpDir(), 'victim.txt');
    writeFileSync(target, 'untouched');
    symlinkSync(target, join(dir, '.a.txt.tmp'));
    await writeOutputs(dir, [{ name: 'a.txt', data: 'hello' }]);
    expect(readFileSync(target, 'utf8')).toBe('untouched');
    expect(readFileSync(join(dir, 'a.txt'), 'utf8')).toBe('hello');
    expect(readdirSync(dir)).toEqual(['a.txt']);
  });

  it('replaces a symlink at the final name instead of writing through it', async () => {
    const dir = tmpDir();
    const target = join(tmpDir(), 'victim.txt');
    writeFileSync(target, 'untouched');
    symlinkSync(target, join(dir, 'a.txt'));
    await writeOutputs(dir, [{ name: 'a.txt', data: 'hello' }]);
    expect(readFileSync(target, 'utf8')).toBe('untouched');
    expect(lstatSync(join(dir, 'a.txt')).isSymbolicLink()).toBe(false);
  });
});

describe('writeOutputs cleanup', () => {
  it('removes the --out folders it created when the write fails', async () => {
    const parent = tmpDir();
    const outDir = join(parent, 'a', 'b');
    // A 300-byte name passes the separator check but fails at write time (ENAMETOOLONG).
    await expect(writeOutputs(outDir, [{ name: 'x'.repeat(300), data: 'x' }])).rejects.toThrow(
      /Cannot write/,
    );
    expect(readdirSync(parent)).toEqual([]);
  });

  it('keeps an existing --out folder when the write fails', async () => {
    const outDir = tmpDir();
    writeFileSync(join(outDir, 'keep.txt'), 'k');
    await expect(writeOutputs(outDir, [{ name: 'x'.repeat(300), data: 'x' }])).rejects.toThrow(
      /Cannot write/,
    );
    expect(readdirSync(outDir)).toEqual(['keep.txt']);
    const empty = tmpDir();
    await expect(writeOutputs(empty, [{ name: 'x'.repeat(300), data: 'x' }])).rejects.toThrow(
      /Cannot write/,
    );
    expect(existsSync(empty)).toBe(true); // existed before the run: never removed
  });
});
