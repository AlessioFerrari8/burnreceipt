/**
 * What: the Claude Code adapter: finds transcript files and turns each JSONL line into normalized Events.
 * Why: this file is the privacy boundary (spec §5.3). Prompt text, tool inputs and
 * paths are read here and immediately reduced to numbers, tool names, extensions,
 * short hashes and the project's folder name; nothing after this file ever sees transcript text.
 */
import { createHash } from 'node:crypto';
import { readdir, stat } from 'node:fs/promises';
import { basename, join, relative, sep } from 'node:path';
import { splitLines } from '../jsonl';
import { projectFolder, projectName } from '../project-name';
import type {
  AgentAdapter,
  DiscoverOptions,
  Event,
  SourceFile,
  SourceStats,
  ToolEvent,
  UsageEvent,
} from '../types';
import {
  countAssistantPhrases,
  countPromptHabits,
  countWords,
  INTERRUPT_PREFIX,
  startsWithHarnessMarkup,
} from '../vocab';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
// Token counts: anything that is not a finite non-negative number counts as 0 (schema drift, research 01 §3.9).
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);

const EDIT_TOOLS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit']);

export function shortHash(s: string): string {
  return createHash('sha1').update(s).digest('hex').slice(0, 12);
}

/** Lowercase extension of a POSIX or Windows path; undefined if absent or odd (it could leak part of a name). */
export function fileExtension(path: string): string | undefined {
  const name = path.split(/[\\/]/).pop() ?? '';
  const dot = name.lastIndexOf('.');
  if (dot <= 0) return undefined; // no dot, or a dotfile like .env
  const ext = name.slice(dot + 1).toLowerCase();
  return /^[a-z0-9]{1,8}$/.test(ext) ? ext : undefined;
}

/** Number of lines in a string; a trailing newline does not start a new line. */
export function countLines(s: unknown): number {
  if (typeof s !== 'string' || s === '') return 0;
  return s.replace(/\n$/, '').split('\n').length;
}

// ---------------------------------------------------------------- discover

export async function discover(opts: DiscoverOptions): Promise<SourceFile[]> {
  const projectsDir = join(opts.configDir, 'projects');
  const found: SourceFile[] = [];

  async function walk(dir: string): Promise<void> {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []); // missing or unreadable: nothing to read
    for (const entry of entries) {
      const full = join(dir, entry.name);
      // Dirent.isDirectory()/isFile() are false for symlinks, so links are never followed.
      if (entry.isDirectory()) {
        await walk(full);
        continue;
      }
      if (!entry.isFile() || !entry.name.endsWith('.jsonl')) continue; // allowlist: only *.jsonl (spec §10)
      const parts = relative(projectsDir, full).split(sep);
      if (parts.length < 2) continue; // a .jsonl directly inside projects/ belongs to no project
      const st = await stat(full).catch(() => null);
      // A file last modified before the period cannot contain events inside it.
      if (!st || st.mtimeMs < opts.sinceMs) continue;
      found.push({
        path: full,
        size: st.size,
        mtimeMs: st.mtimeMs,
        projectKey: parts[0],
        isSubagent: parts.includes('subagents'),
      });
    }
  }

  await walk(projectsDir);
  return found.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

// ---------------------------------------------------------------- one line -> events

export interface FileContext {
  project: string;
  /** Set by the first line whose cwd encodes to the project folder; null until then. */
  projectName: string | null;
  isSubagent: boolean;
  fallbackSession: string;
  usageById: Map<string, UsageEvent>; // filled per line, emitted at the end of the file
  seen: Set<string>; // tool_use ids and text-block hashes already counted
}

export function newFileContext(file: SourceFile): FileContext {
  return {
    project: file.projectKey,
    projectName: null,
    isSubagent: file.isSubagent,
    fallbackSession: basename(file.path, '.jsonl'),
    usageById: new Map(),
    seen: new Set(),
  };
}

/** The project fields of an event: the folder, and its name once a line proved it. */
function projectOf(ctx: FileContext): { project: string; projectName?: string } {
  return ctx.projectName === null
    ? { project: ctx.project }
    : { project: ctx.project, projectName: ctx.projectName };
}

/**
 * The cwd drifts mid-session (research 01 §3.12), so only a cwd that encodes to the project
 * folder is the project's own; of it, only the last folder is kept.
 */
function learnProjectName(line: Obj, ctx: FileContext): void {
  if (ctx.projectName !== null) return;
  const cwd = str(line.cwd);
  if (cwd === undefined || projectFolder(cwd) !== ctx.project) return;
  ctx.projectName = projectName(cwd) || null;
}

export function lineToEvents(line: unknown, ctx: FileContext): Event[] {
  if (!isObj(line)) return [];
  learnProjectName(line, ctx);
  const ts = Date.parse(str(line.timestamp) ?? '');
  if (!Number.isFinite(ts)) return []; // metadata lines (mode, ai-title, snapshots) have no timestamp
  const session = str(line.sessionId) ?? ctx.fallbackSession;
  const sidechain = line.isSidechain === true || ctx.isSubagent;
  let events: Event[] = [];
  if (line.type === 'assistant') events = assistantEvents(line, ctx, ts, session, sidechain);
  else if (line.type === 'user') events = userEvents(line, ctx, ts, session, sidechain);
  // Every timestamped line counts for active time: add a bare tick when nothing else carries this timestamp.
  if (events.length === 0) events.push({ kind: 'tick', ts, session });
  return events;
}

function tokenCounts(u: Obj) {
  const split = isObj(u.cache_creation) ? u.cache_creation : null;
  // Newer versions split cache writes into 5m/1h; older ones only give the total (billed as 5m).
  return {
    input: num(u.input_tokens),
    output: num(u.output_tokens),
    cacheWrite5m: split ? num(split.ephemeral_5m_input_tokens) : num(u.cache_creation_input_tokens),
    cacheWrite1h: split ? num(split.ephemeral_1h_input_tokens) : 0,
    cacheRead: num(u.cache_read_input_tokens),
  };
}

function assistantEvents(
  line: Obj,
  ctx: FileContext,
  ts: number,
  session: string,
  sidechain: boolean,
): Event[] {
  const msg = isObj(line.message) ? line.message : {};
  const model = str(msg.model) ?? 'unknown';
  // <synthetic> lines are client-side placeholders for API errors: zero tokens, counted as errors (research 01 §3.3).
  if (model === '<synthetic>' || line.isApiErrorMessage === true) {
    const status =
      typeof line.apiErrorStatus === 'number'
        ? line.apiErrorStatus
        : line.error === 'rate_limit'
          ? 429
          : undefined;
    return [{ kind: 'apiError', ts, session, status }];
  }
  const id = str(msg.id) ?? str(line.requestId) ?? `${session}:${ts}`;
  if (isObj(msg.usage)) {
    // Streaming writes the same message on several lines with growing output_tokens: keep the max (research 01 §3.1).
    const usage: UsageEvent = {
      kind: 'usage',
      ts,
      session,
      ...projectOf(ctx),
      sidechain,
      id,
      model,
      ...tokenCounts(msg.usage),
    };
    const prev = ctx.usageById.get(id);
    if (!prev || usage.output >= prev.output) ctx.usageById.set(id, usage);
  }
  const events: Event[] = [];
  for (const block of Array.isArray(msg.content) ? msg.content : []) {
    if (!isObj(block)) continue;
    if (block.type === 'tool_use') {
      const key = `tool:${str(block.id) ?? shortHash(JSON.stringify(block))}`;
      if (ctx.seen.has(key)) continue;
      ctx.seen.add(key);
      events.push(toolEvent(block, ts, session, ctx, sidechain));
    } else if (block.type === 'text' && typeof block.text === 'string') {
      // Duplicated lines repeat text blocks too; the hash stays in memory only (plan decision D12).
      const key = `text:${id}:${shortHash(block.text)}`;
      if (ctx.seen.has(key)) continue;
      ctx.seen.add(key);
      const counters = countAssistantPhrases(block.text);
      if (Object.keys(counters).length > 0) events.push({ kind: 'phrase', ts, session, counters });
    }
  }
  return events;
}

function toolEvent(
  block: Obj,
  ts: number,
  session: string,
  ctx: FileContext,
  sidechain: boolean,
): ToolEvent {
  const rawName = (str(block.name) ?? 'unknown').slice(0, 64);
  const input = isObj(block.input) ? block.input : {};
  // The subagent tool is 'Task' in older Claude Code versions and 'Agent' in newer ones (research 01 §2).
  const event: ToolEvent = {
    kind: 'tool',
    ts,
    session,
    ...projectOf(ctx),
    sidechain,
    name: rawName === 'Task' ? 'Agent' : rawName,
  };
  if (rawName.startsWith('mcp__')) {
    event.name = 'mcp';
    event.mcpServer = rawName.split('__')[1] || 'unknown';
  }
  const path = str(input.file_path) ?? str(input.notebook_path);
  if (path) {
    event.fileExt = fileExtension(path);
    event.fileKey = shortHash(path); // lets us count distinct files without keeping the path
  }
  if (EDIT_TOOLS.has(rawName)) {
    let added = 0;
    let removed = 0;
    if (rawName === 'Edit') {
      added = countLines(input.new_string);
      removed = countLines(input.old_string);
    } else if (rawName === 'MultiEdit') {
      for (const e of Array.isArray(input.edits) ? input.edits : []) {
        if (!isObj(e)) continue;
        added += countLines(e.new_string);
        removed += countLines(e.old_string);
      }
    } else if (rawName === 'Write') {
      added = countLines(input.content);
    } else {
      added = countLines(input.new_source); // NotebookEdit
    }
    event.linesAdded = added;
    event.linesRemoved = removed;
  }
  return event;
}

/** The prompt text if this user line was typed by a human (spec §7 stat 10), otherwise null. */
export function humanPromptText(line: Obj, sidechain: boolean): string | null {
  if (sidechain || line.isMeta === true || line.isCompactSummary === true) return null;
  const origin = isObj(line.origin) ? str(line.origin.kind) : undefined;
  if (origin !== undefined && origin !== 'human') return null;
  const content = isObj(line.message) ? line.message.content : undefined;
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return null;
  const parts: string[] = [];
  for (const block of content) {
    if (!isObj(block)) return null;
    if (block.type === 'text' && typeof block.text === 'string') parts.push(block.text);
    else if (block.type !== 'image') return null; // tool_result or anything unknown: not typed by a human
  }
  return parts.join('\n');
}

function userEvents(
  line: Obj,
  ctx: FileContext,
  ts: number,
  session: string,
  sidechain: boolean,
): Event[] {
  const events: Event[] = [];
  const content = isObj(line.message) ? line.message.content : undefined;
  if (Array.isArray(content)) {
    for (const block of content) {
      if (isObj(block) && block.type === 'tool_result')
        events.push({ kind: 'toolResult', ts, session, isError: block.is_error === true });
    }
  }
  const text = humanPromptText(line, sidechain);
  if (text === null) return events;
  // Checked before the harness filter, because the interrupt marker is also harness markup (plan decision D11).
  if (text.trimStart().startsWith(INTERRUPT_PREFIX)) {
    events.push({ kind: 'phrase', ts, session, counters: { interrupt: 1 } });
    return events;
  }
  if (startsWithHarnessMarkup(text)) return events;
  // Only lengths and fixed-vocabulary counters leave this function; the text is dropped here.
  events.push({
    kind: 'prompt',
    ts,
    session,
    ...projectOf(ctx),
    chars: text.length,
    words: countWords(text),
    counters: countPromptHabits(text),
  });
  return events;
}

// ---------------------------------------------------------------- read

export async function* read(file: SourceFile, stats: SourceStats): AsyncGenerator<Event> {
  stats.files++;
  const ctx = newFileContext(file);
  for await (const line of splitLines(file.path, file.size, stats)) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      stats.skippedLines++; // corrupt line, or the truncated tail of a live session file
      continue;
    }
    yield* lineToEvents(parsed, ctx);
  }
  // Usage goes last: only at the end of the file do we know the final output_tokens of each
  // message, and the project name if a later line proved it.
  for (const usage of ctx.usageById.values()) yield { ...usage, ...projectOf(ctx) };
}

export const claudeCode: AgentAdapter = {
  id: 'claude-code',
  displayName: 'Claude Code',
  discover,
  read,
};
