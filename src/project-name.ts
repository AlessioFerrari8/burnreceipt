/**
 * What: the name a project is shown under, and the name of the folder Claude Code keeps its
 * transcripts in.
 * Why: the transcripts, the prompt history and the --highlights excerpt must name a project the
 * same way, or the story cannot be matched to the video (spec §5.1). Only the last folder of a
 * path is ever shown: the rest can hold the user name.
 */
import { truncate } from './format';
import { UNSAFE } from './term';

// Same cap as the other names in --json: folder names come from paths we do not control.
const MAX_NAME_CHARS = 64;

/**
 * Last non-empty segment of a POSIX or Windows path (node:path on POSIX does not split "\"), on
 * one line and without control characters. '' when nothing printable is left: show an alias then.
 */
export function projectName(path: string): string {
  const parts = path.split(/[\\/]/).filter((p) => p !== '');
  const last = parts[parts.length - 1] ?? path;
  const clean = last.replace(/\s/g, ' ').replace(UNSAFE, '').replace(/ {2,}/g, ' ').trim();
  return truncate(clean, MAX_NAME_CHARS);
}

/**
 * The folder under projects/ of a session started in `cwd`: every character outside A-Z, a-z
 * and 0-9 becomes "-" (research 01 §1). Lossy, so it is compared, never decoded.
 */
export function projectFolder(cwd: string): string {
  return cwd.replace(/[^A-Za-z0-9]/g, '-');
}
