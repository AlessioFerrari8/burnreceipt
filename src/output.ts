/**
 * What: writes the output files into the --out folder.
 * Why: all-or-nothing (spec §12): every file is first written under a temporary
 * name, and only when all of them succeeded are they renamed into place. We never
 * write anywhere else, and never write through a symlink found in the folder.
 */
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { userError } from './errors';

export interface OutputFile {
  name: string;
  data: string | Uint8Array;
}

const tempName = (name: string) => `.${name}.tmp`;

async function removeAll(paths: string[]): Promise<void> {
  await Promise.all(paths.map((p) => rm(p, { force: true })));
}

export async function writeOutputs(outDir: string, files: OutputFile[]): Promise<string[]> {
  for (const f of files) {
    // Names come from renderAll(), but a path separator here would escape --out: refuse it.
    if (basename(f.name) !== f.name || f.name === '.' || f.name === '..') {
      throw new Error(`invalid output file name: ${f.name}`);
    }
  }
  const temps: string[] = [];
  try {
    await mkdir(outDir, { recursive: true });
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
