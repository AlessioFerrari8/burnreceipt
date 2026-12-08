/**
 * What: picks a small, ordered excerpt of the prompt history (the first prompt of the longest
 * sessions, per project and on the busiest day) for the agent that writes the story.
 * Why: --highlights is the only place where prompt text leaves the tool (spec §5.1), so it is
 * kept short, cleaned of anything a terminal would interpret, and capped in bytes. Pure: no I/O
 * and no clock; the CLI reads history.jsonl and prints the result.
 */
import { projectAlias } from './aggregate';
import { truncate } from './format';
import { projectName } from './project-name';
import { type HistoryEntry, isSlashCommand } from './sources/history';
import { UNSAFE } from './term';
import { localParts } from './time';
import { startsWithHarnessMarkup } from './vocab';
import { rankProjects } from './year';

export const HIGHLIGHTS_MAX_BYTES = 15_000;
export const SNIPPET_CHARS = 200;
const TOP_PROJECTS = 5;
const MAX_OPENERS = 8;

export interface Highlights {
  period: string;
  projects: {
    name: string;
    prompts: number;
    activeDays: number;
    firstDay: string;
    lastDay: string;
    openers: string[];
  }[];
  busiestDay: { date: string; openers: string[] } | null;
}

// Image and paste placeholders carry no content: "[Image #1]", "[Pasted text #2 +5 lines]".
const PLACEHOLDER = /\[(?:Image|Pasted text) #\d+(?: \+\d+ lines)?\]/g;

/** Order matters: whitespace becomes a space before UNSAFE goes, or "a\nb" would become "ab". */
function cleanText(raw: string): string {
  const s = raw
    .replace(PLACEHOLDER, ' ')
    .replace(/\s/g, ' ')
    .replace(UNSAFE, '')
    .replace(/ {2,}/g, ' ')
    .trim();
  return truncate(s, SNIPPET_CHARS);
}

interface Session {
  project: string;
  count: number;
  durationMs: number;
  firstTs: number;
  opener: string | null;
  openerTs: number;
}

function sessionsOf(entries: HistoryEntry[]): Session[] {
  const groups = new Map<string, HistoryEntry[]>();
  for (const e of entries) {
    if (e.session === null) continue;
    const list = groups.get(e.session);
    if (list) list.push(e);
    else groups.set(e.session, [e]);
  }
  const sessions: Session[] = [];
  for (const list of groups.values()) {
    let opener: string | null = null;
    let openerTs = 0;
    for (const e of list) {
      const text = e.text;
      if (text === undefined || isSlashCommand(text) || startsWithHarnessMarkup(text)) continue;
      const cleaned = cleanText(text);
      if (cleaned.split(/\s+/).filter((w) => w !== '').length < 2) continue;
      opener = cleaned;
      openerTs = e.ts;
      break;
    }
    if (opener === null) continue;
    sessions.push({
      project: list[0].project,
      count: list.length,
      durationMs: list[list.length - 1].ts - list[0].ts,
      firstTs: list[0].ts,
      opener,
      openerTs,
    });
  }
  // Longest first, fully deterministic.
  return sessions.sort(
    (a, b) => b.count - a.count || b.durationMs - a.durationMs || a.firstTs - b.firstTs,
  );
}

function pickOpeners(sessions: Session[], cap: number): string[] {
  const out = new Set<string>();
  for (const s of sessions) {
    if (out.size >= cap) break;
    if (s.opener !== null) out.add(s.opener);
  }
  return [...out];
}

export function buildHighlights(
  entries: HistoryEntry[],
  opts: { includeNames: boolean; tz: string; period: string },
): Highlights {
  const { tz } = opts;
  const sorted = [...entries].sort((a, b) => a.ts - b.ts);
  const sessions = sessionsOf(sorted);

  const dayCounts = new Map<string, number>();
  for (const e of sorted) {
    const d = localParts(e.ts, tz).date;
    dayCounts.set(d, (dayCounts.get(d) ?? 0) + 1);
  }
  // Days in order, strict >: the older day wins a tie (same rule as the yearly aggregate).
  let busiest: string | null = null;
  for (const d of [...dayCounts.keys()].sort())
    if (busiest === null || (dayCounts.get(d) ?? 0) > (dayCounts.get(busiest) ?? 0)) busiest = d;

  const ranked = rankProjects(sorted).slice(0, TOP_PROJECTS);
  const busiestSessions =
    busiest === null ? [] : sessions.filter((s) => localParts(s.openerTs, tz).date === busiest);

  const build = (cap: number): Highlights => ({
    period: opts.period,
    projects: ranked.map(([path, list], i) => {
      const days = [...new Set(list.map((e) => localParts(e.ts, tz).date))].sort();
      return {
        // The same name as year.projects.top and projects.top, so the agent can match them.
        name: (opts.includeNames && projectName(path)) || projectAlias(i),
        prompts: list.length,
        activeDays: days.length,
        firstDay: days[0],
        lastDay: days[days.length - 1],
        openers: pickOpeners(
          sessions.filter((s) => s.project === path),
          cap,
        ),
      };
    }),
    busiestDay:
      busiest === null ? null : { date: busiest, openers: pickOpeners(busiestSessions, cap) },
  });

  // One shared cap, lowered until the JSON fits; with 0 it always does (5 names of 64 chars).
  for (let cap = MAX_OPENERS; cap > 0; cap--) {
    const h = build(cap);
    if (Buffer.byteLength(JSON.stringify(h, null, 2), 'utf8') <= HIGHLIGHTS_MAX_BYTES) return h;
  }
  return build(0);
}
