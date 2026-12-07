/**
 * What: writes the output files into the --out folder.
 * Why: all-or-nothing (spec §12): every file is first written under a temporary
 * name, and only when all of them succeeded are they renamed into place. We never
 * write anywhere else, and never write through a symlink found in the folder.
 */
import { mkdir, rename, rm, rmdir, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { userError } from './errors';

export interface OutputFile {
  name: string;
  data: string | Uint8Array;
}

const tempName = (name: string) => `.${name}.tmp`;

async function removeAll(paths: string[]): Promise<void> {
  await Promise.all(paths.map((p) => rm(p, { force: true })));
}

/** Removes the folders mkdir created (outDir up to firstCreated), only while they are empty. */
async function removeCreatedDirs(outDir: string, firstCreated: string | undefined): Promise<void> {
  if (!firstCreated) return; // the folder existed before this run: never remove it
  let dir = resolve(outDir); // mkdir reports firstCreated as an absolute path
  console.error('[br-debug] resolve(outDir)=%j firstCreated=%j', dir, firstCreated);
  for (;;) {
    // Never climb above the first folder this run created.
    if (dir !== firstCreated && !dir.startsWith(firstCreated + sep)) {
      console.error('[br-debug] stop: outside firstCreated %j', dir);
      return;
    }
    try {
      await rmdir(dir); // fails on a non-empty folder, so nothing that holds files is ever removed
      console.error('[br-debug] rmdir ok %j', dir);
    } catch (e) {
      console.error('[br-debug] rmdir failed %j %s', dir, (e as Error).message);
      return;
    }
    if (dir === firstCreated) return;
    const parent = dirname(dir);
    if (parent === dir) return;
    dir = parent;
  }
}

export async function writeOutputs(outDir: string, files: OutputFile[]): Promise<string[]> {
  for (const f of files) {
    // Names come from renderAll(), but a path separator here would escape --out: refuse it.
    if (basename(f.name) !== f.name || f.name === '.' || f.name === '..') {
      throw new Error(`invalid output file name: ${f.name}`);
    }
  }
  const temps: string[] = [];
  let firstCreated: string | undefined; // the top-most folder this run created, if any
  try {
    firstCreated = await mkdir(outDir, { recursive: true });
    for (const f of files) {
      const temp = join(outDir, tempName(f.name));
      // rm drops a leftover (or planted symlink) from an interrupted run; 'wx' (O_EXCL) then
      // refuses to open anything that reappeared there, so we never write through a link.
      await rm(temp, { force: true });
      temps.push(temp);
      await writeFile(temp, f.data, { flag: 'wx' });
    }
  } catch (err) {
    await removeAll(temps);
    await removeCreatedDirs(outDir, firstCreated);
    throw userError(`Cannot write to ${outDir}: ${(err as Error).message}`);
  }
  const written: string[] = [];
  try {
    for (const f of files) {
      const final = join(outDir, f.name);
      // rename replaces a file (or a symlink itself, not its target) from a previous run.
      await rename(join(outDir, tempName(f.name)), final);
      written.push(final);
    }
  } catch (err) {
    await removeAll(temps);
    throw userError(`Cannot write to ${outDir}: ${(err as Error).message}`);
  }
  return written;
}
