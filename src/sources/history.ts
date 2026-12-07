/**
 * What: reads Claude Code's history.jsonl (one line per typed prompt) into timestamps, projects and, on request, text.
 * Why: the file is a second data source (spec §4) with a layout owned by Claude Code. Malformed lines are
 * counted and dropped, any file error becomes an empty result plus a warning, and warnings never name a path.
 * Pasted contents are never read, and prompt text leaves the function only when the caller asks for it.
 */
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { splitLines } from '../jsonl';
import type { SourceStats } from '../types';
import { startsWithHarnessMarkup } from '../vocab';

export interface HistoryEntry {
  /** milliseconds since epoch */
  ts: number;
  /** As written in the file (an absolute path), not the encoded folder name used under projects/. */
  project: string;
  session: string | null;
  text?: string;
}

export interface HistoryRead {
  /** Sorted by ts ascending. */
  entries: HistoryEntry[];
  /** Malformed lines in the whole file, whatever the range. */
  skipped: number;
}

const FILE = 'history.jsonl';
// Below this a timestamp is in seconds (or garbage): ms timestamps of any real date are above 1e12.
const MIN_MS = 1e12;
// A typed slash command: "/usage", "/model x", "/plugin:skill args". A path like "/home/x" has a second slash in the first token.
const SLASH_COMMAND = /^\/[A-Za-z][\w:-]*(\s|$)/;

/** True for a typed slash command ("/usage", "/model x"); a path like "/home/x" is not one. */
export function isSlashCommand(text: string): boolean {
  return SLASH_COMMAND.test(text.trimStart());
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

export async function readHistory(
  claudeDir: string,
  range: { sinceMs: number; untilMs: number },
  opts: { withText: boolean },
  warnings: string[],
): Promise<HistoryRead> {
  const path = join(claudeDir, FILE);
  const stats: SourceStats = { files: 0, lines: 0, skippedLines: 0, bytes: 0 };
  const entries: HistoryEntry[] = [];
  let skipped = 0;

  try {
    const st = await stat(path);
    if (!st.isFile()) throw new Error('not a file');
    for await (const line of splitLines(path, st.size, stats)) {
      let raw: unknown;
      try {
        raw = JSON.parse(line);
      } catch {
        skipped++;
        continue;
      }
      if (!isObj(raw)) {
        skipped++;
        continue;
      }
      const { timestamp, project, display, sessionId } = raw;
      if (
        typeof timestamp !== 'number' ||
        !Number.isInteger(timestamp) ||
        timestamp < MIN_MS ||
        typeof project !== 'string' ||
        project === '' ||
        typeof display !== 'string'
      ) {
        skipped++;
        continue;
      }
      if (timestamp < range.sinceMs || timestamp >= range.untilMs) continue;
      if (startsWithHarnessMarkup(display) || isSlashCommand(display)) continue;

      const entry: HistoryEntry = {
        ts: timestamp,
        project,
        session: typeof sessionId === 'string' && sessionId !== '' ? sessionId : null,
      };
      if (opts.withText) entry.text = display;
      entries.push(entry);
    }
  } catch {
    // Discard everything, even a partial read: no half-data in silence.
    warnings.push(`${FILE} not found or unreadable: prompt history omitted.`);
    return { entries: [], skipped: 0 };
  }

  skipped += stats.skippedLines; // lines over the length limit, dropped by splitLines
  if (skipped > 0) {
    warnings.push(`${FILE}: ${skipped} malformed ${skipped === 1 ? 'line' : 'lines'} skipped.`);
  }
  entries.sort((a, b) => a.ts - b.ts);
  return { entries, skipped };
}
