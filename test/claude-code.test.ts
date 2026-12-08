import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { activeMs } from '../src/active-time';
import {
  claudeCode,
  countLines,
  discover,
  fileExtension,
  lineToEvents,
  newFileContext,
} from '../src/adapters/claude-code';
import { DEFAULT_IDLE_MS } from '../src/constants';
import type { Event, SourceFile, SourceStats, ToolEvent, UsageEvent } from '../src/types';
import {
  assistantLines,
  FIXTURE_EXPECTED,
  PERIOD,
  PROJECT_MAIN,
  syntheticError,
  systemLine,
  text,
  toolResult,
  toolUse,
  userPrompt,
  writeFixtureTree,
} from './helpers/fixture';

const T = Date.parse('2026-10-01T10:00:00Z');
const file = (o: Partial<SourceFile> = {}): SourceFile => ({
  path: '/x/s1.jsonl',
  size: 0,
  mtimeMs: 0,
  projectKey: 'proj',
  isSubagent: false,
  ...o,
});
const kinds = (events: Event[]) => events.map((e) => e.kind);

function toolFrom(block: Record<string, unknown>): ToolEvent {
  const [line] = assistantLines({
    session: 's1',
    startTs: T,
    msgId: 'm1',
    model: 'm',
    usage: { input: 0, output: 1 },
    blocks: [block],
  });
  return lineToEvents(line, newFileContext(file())).find((e) => e.kind === 'tool') as ToolEvent;
}

describe('lineToEvents', () => {
  it('turns <synthetic> lines into apiError events with no tokens', () => {
    const ctx = newFileContext(file());
    expect(lineToEvents(syntheticError('s1', T, 429), ctx)).toEqual([
      { kind: 'apiError', ts: T, session: 's1', status: 429 },
    ]);
    expect(ctx.usageById.size).toBe(0);
  });

  it('dedups usage by message id keeping the max output', () => {
    const ctx = newFileContext(file());
    const lines = assistantLines({
      session: 's1',
      startTs: T,
      msgId: 'm1',
      model: 'claude-opus-5-5',
      usage: { input: 1, output: 300 },
      blocks: [text('a'), text('b'), text('c')],
    });
    for (const l of [...lines, lines[2]]) lineToEvents(l, ctx);
    expect([...ctx.usageById.values()].map((u) => u.output)).toEqual([300]);
  });

  it('counts a tool_use once even if its line is duplicated, and maps Task to Agent', () => {
    const ctx = newFileContext(file());
    const [line] = assistantLines({
      session: 's1',
      startTs: T,
      msgId: 'm1',
      model: 'm',
      usage: { input: 0, output: 1 },
      blocks: [toolUse('t1', 'Task', {})],
    });
    const first = lineToEvents(line, ctx);
    const again = lineToEvents(line, ctx);
    expect((first.find((e) => e.kind === 'tool') as ToolEvent).name).toBe('Agent');
    expect(again.filter((e) => e.kind === 'tool')).toHaveLength(0);
    expect(kinds(again)).toEqual(['tick']); // the timestamp still feeds active time
  });

  it('counts an assistant phrase once when a streaming text line is duplicated (D12)', () => {
    const ctx = newFileContext(file());
    const [line] = assistantLines({
      session: 's1',
      startTs: T,
      msgId: 'm1',
      model: 'm',
      usage: { input: 0, output: 1 },
      blocks: [text("You're absolutely right.")],
    });
    expect(lineToEvents(line, ctx)).toEqual([
      { kind: 'phrase', ts: T, session: 's1', counters: { absolutelyRight: 1 } },
    ]);
    expect(kinds(lineToEvents(line, ctx))).toEqual(['tick']);
    // The same text in a different message is a new phrase.
    const [other] = assistantLines({
      session: 's1',
      startTs: T,
      msgId: 'm2',
      model: 'm',
      usage: { input: 0, output: 1 },
      blocks: [text("You're absolutely right.")],
    });
    expect(kinds(lineToEvents(other, ctx))).toEqual(['phrase']);
  });

  it('groups MCP tools by server', () => {
    const t = toolFrom(toolUse('t1', 'mcp__github__create_issue', { title: 'x' }));
    expect(t.name).toBe('mcp');
    expect(t.mcpServer).toBe('github');
  });

  it('keeps only extension and hash of edited files, and counts lines', () => {
    const edit = toolFrom(
      toolUse('t1', 'Edit', {
        file_path: 'C:\\work\\acme\\src\\app.ts',
        old_string: 'a\nb',
        new_string: 'a\nb\nc\nd',
      }),
    );
    expect(edit.fileExt).toBe('ts');
    expect(edit.fileKey).toMatch(/^[0-9a-f]{12}$/);
    expect([edit.linesAdded, edit.linesRemoved]).toEqual([4, 2]);
    const multi = toolFrom(
      toolUse('t2', 'MultiEdit', {
        file_path: '/a/b.py',
        edits: [
          { old_string: 'a', new_string: 'b\nc' },
          { old_string: 'x\ny', new_string: '' },
        ],
      }),
    );
    expect([multi.linesAdded, multi.linesRemoved]).toEqual([2, 3]);
    const write = toolFrom(toolUse('t3', 'Write', { file_path: '/a/b.rs', content: 'x\n' }));
    expect([write.linesAdded, write.linesRemoved]).toEqual([1, 0]);
  });

  it('fileExtension handles Windows and POSIX paths and refuses odd extensions', () => {
    expect(fileExtension('C:\\work\\acme\\src\\app.ts')).toBe('ts');
    expect(fileExtension('/a/b/Component.TSX')).toBe('tsx');
    expect(fileExtension('/a/b/Makefile')).toBeUndefined();
    expect(fileExtension('/a/.env')).toBeUndefined();
    expect(fileExtension('/a/notes.my-secret-name')).toBeUndefined();
  });

  it('countLines', () => {
    expect([
      countLines(''),
      countLines('a'),
      countLines('a\nb'),
      countLines('a\n'),
      countLines(undefined),
    ]).toEqual([0, 1, 2, 1, 0]);
  });

  it('recognizes human prompts and skips harness lines (spec §7 stat 10)', () => {
    const one = (line: Record<string, unknown>) => lineToEvents(line, newFileContext(file()));
    const p = one(userPrompt('s1', T, 'please fix it'));
    expect(p).toEqual([
      {
        kind: 'prompt',
        ts: T,
        session: 's1',
        project: 'proj',
        chars: 13,
        words: 3,
        counters: { please: 1 },
      },
    ]);
    expect(kinds(one(userPrompt('s1', T, 'x', { isMeta: true })))).toEqual(['tick']);
    expect(kinds(one(userPrompt('s1', T, 'x', { isCompactSummary: true })))).toEqual(['tick']);
    expect(kinds(one(userPrompt('s1', T, 'x', { origin: { kind: 'task-notification' } })))).toEqual(
      ['tick'],
    );
    expect(kinds(one(userPrompt('s1', T, 'x', { origin: { kind: 'human' } })))).toEqual(['prompt']);
    expect(kinds(one(userPrompt('s1', T, '<command-name>/clear</command-name>')))).toEqual([
      'tick',
    ]);
    expect(
      kinds(
        one(
          userPrompt('s1', T, [
            { type: 'text', text: 'hi' },
            { type: 'image', source: {} },
          ]),
        ),
      ),
    ).toEqual(['prompt']);
    expect(kinds(one(toolResult('s1', T, 'tu1', true)))).toEqual(['toolResult']);
    expect(one(userPrompt('s1', T, '[Request interrupted by user]'))).toEqual([
      { kind: 'phrase', ts: T, session: 's1', counters: { interrupt: 1 } },
    ]);
  });

  it('ignores human-looking prompts in sidechains (they are the parent agent talking)', () => {
    expect(
      kinds(
        lineToEvents(userPrompt('s1', T, 'continue'), newFileContext(file({ isSubagent: true }))),
      ),
    ).toEqual(['tick']);
  });

  it('adds a tick for other timestamped lines and ignores lines without timestamp', () => {
    expect(kinds(lineToEvents(systemLine('s1', T), newFileContext(file())))).toEqual(['tick']);
    expect(lineToEvents({ type: 'mode', mode: 'x' }, newFileContext(file()))).toEqual([]);
    expect(lineToEvents(42, newFileContext(file()))).toEqual([]);
  });
});

describe('project name', () => {
  const inFolder = (projectKey: string) => newFileContext(file({ projectKey }));
  const promptIn = (cwd: string, ts = T) => ({ ...userPrompt('s1', ts, 'fix the bug'), cwd });

  it('is the last folder of the cwd that the project folder encodes', () => {
    const [p] = lineToEvents(
      promptIn('/home/user/secret-client-acme'),
      inFolder('-home-user-secret-client-acme'),
    );
    expect(p).toMatchObject({
      kind: 'prompt',
      project: '-home-user-secret-client-acme',
      projectName: 'secret-client-acme',
    });
  });

  it('skips a cwd that drifted into a subfolder, and keeps the name once a line proved it', () => {
    const ctx = inFolder('-home-user-acme');
    const [drifted] = lineToEvents(promptIn('/home/user/acme/src'), ctx);
    expect(drifted).not.toHaveProperty('projectName');
    lineToEvents(promptIn('/home/user/acme', T + 1000), ctx);
    const [later] = lineToEvents(promptIn('/home/user/acme/src', T + 2000), ctx);
    expect(later).toMatchObject({ projectName: 'acme' });
  });

  it('reads Windows paths and cleans control characters out of the name', () => {
    const [win] = lineToEvents(promptIn('C:\\Users\\me\\My App'), inFolder('C--Users-me-My-App'));
    expect(win).toMatchObject({ projectName: 'My App' });
    const [odd] = lineToEvents(promptIn('/srv/my\tapp\u0007'), inFolder('-srv-my-app-'));
    expect(odd).toMatchObject({ projectName: 'my app' });
  });

  it('is never another folder: a cwd that does not encode to the folder gives no name', () => {
    const [p] = lineToEvents(promptIn('/home/user/other'), inFolder('-home-user-acme'));
    expect(p).not.toHaveProperty('projectName');
  });
});

describe('discover', () => {
  it('lists only jsonl under projects/, skipping files older than the period', async () => {
    const root = mkdtempSync(join(tmpdir(), 'br-cc-'));
    const fx = writeFixtureTree(root);
    const files = await discover({ configDir: root, sinceMs: PERIOD.sinceMs });
    expect(files.map((f) => f.path).sort()).toEqual(
      [fx.mainFile, fx.subagentFile, fx.sideFile, fx.emptyFile].sort(),
    );
    expect(files.find((f) => f.path === fx.subagentFile)?.isSubagent).toBe(true);
    expect(files.find((f) => f.path === fx.mainFile)?.isSubagent).toBe(false);
    expect(files.find((f) => f.path === fx.mainFile)?.projectKey).toBe(PROJECT_MAIN);
    expect(files.some((f) => /history|credentials|MEMORY|\.txt$/.test(f.path))).toBe(false);
  });

  it('includes old files when sinceMs is 0', async () => {
    const root = mkdtempSync(join(tmpdir(), 'br-cc-'));
    writeFixtureTree(root);
    expect(await discover({ configDir: root, sinceMs: 0 })).toHaveLength(5);
  });

  it('returns [] when the folder does not exist', async () => {
    expect(
      await discover({ configDir: join(tmpdir(), `br-missing-${Date.now()}`), sinceMs: 0 }),
    ).toEqual([]);
  });
});

describe('read', () => {
  it('reads the fixture tree: dedup totals, counts skipped lines, emits no raw text', async () => {
    const root = mkdtempSync(join(tmpdir(), 'br-cc-'));
    writeFixtureTree(root);
    const files = await discover({ configDir: root, sinceMs: PERIOD.sinceMs });
    const stats: SourceStats = { files: 0, lines: 0, skippedLines: 0, bytes: 0 };
    const events: Event[] = [];
    for (const f of files) for await (const e of claudeCode.read(f, stats)) events.push(e);

    const usage = events.filter((e): e is UsageEvent => e.kind === 'usage');
    expect(usage.reduce((s, u) => s + u.output, 0)).toBe(FIXTURE_EXPECTED.tokens.output);
    expect(usage.find((u) => u.id === 'm3')?.output).toBe(50); // the U+2028 line was parsed
    expect(stats.skippedLines).toBe(FIXTURE_EXPECTED.skippedLines);
    expect(stats.files).toBe(4);
    expect(events.filter((e) => e.kind === 'prompt')).toHaveLength(FIXTURE_EXPECTED.prompts);
    expect(events.filter((e) => e.kind === 'tool')).toHaveLength(FIXTURE_EXPECTED.toolCalls);

    // Every event of a project carries its folder name, the usage emitted at the end of a file too.
    const names = new Map<string, Set<string>>();
    for (const e of events) {
      if (!('project' in e)) continue;
      const set = names.get(e.kind) ?? new Set<string>();
      set.add(String(e.projectName));
      names.set(e.kind, set);
    }
    const named = (kind: string) => [...(names.get(kind) ?? [])].sort();
    expect(named('prompt')).toEqual(['secret-client-acme', 'side-project']);
    expect(named('usage')).toEqual(['secret-client-acme', 'side-project']);
    expect(named('tool')).toEqual(['secret-client-acme']); // the side session calls no tool

    // Privacy boundary: apart from the project folder key and name (aliased later by aggregate
    // unless --include-names), nothing from the transcript text, paths, commands or branches survives.
    const json = JSON.stringify(events, (k, v) =>
      k === 'project' || k === 'projectName' ? undefined : v,
    );
    for (const secret of [
      'secret',
      'login',
      'acme',
      'README',
      'app.ts',
      'db.py',
      '.env',
      'cat ',
      'feature/',
      'C:\\\\',
    ]) {
      expect(json).not.toContain(secret);
    }
  });

  it('emits timestamps, counters and tool results consistent with FIXTURE_EXPECTED', async () => {
    const root = mkdtempSync(join(tmpdir(), 'br-cc-'));
    writeFixtureTree(root);
    const stats: SourceStats = { files: 0, lines: 0, skippedLines: 0, bytes: 0 };
    const events: Event[] = [];
    for (const f of await discover({ configDir: root, sinceMs: PERIOD.sinceMs }))
      for await (const e of claudeCode.read(f, stats)) events.push(e);

    for (const [session, ms] of Object.entries(FIXTURE_EXPECTED.sessionActiveMs)) {
      expect(
        activeMs(
          events.filter((e) => e.session === session).map((e) => e.ts),
          DEFAULT_IDLE_MS,
        ),
      ).toBe(ms);
    }
    const counters: Record<string, number> = {};
    for (const e of events) {
      if (e.kind === 'phrase' || e.kind === 'prompt')
        for (const [k, v] of Object.entries(e.counters)) counters[k] = (counters[k] ?? 0) + v;
    }
    expect(counters).toEqual(FIXTURE_EXPECTED.counters);
    const results = events.filter((e) => e.kind === 'toolResult');
    expect(results).toHaveLength(FIXTURE_EXPECTED.toolResults);
    expect(results.filter((e) => e.isError)).toHaveLength(FIXTURE_EXPECTED.toolErrors);
    const tools = events.filter((e): e is ToolEvent => e.kind === 'tool');
    expect(tools.reduce((s, t) => s + (t.linesAdded ?? 0), 0)).toBe(FIXTURE_EXPECTED.linesAdded);
    expect(tools.reduce((s, t) => s + (t.linesRemoved ?? 0), 0)).toBe(
      FIXTURE_EXPECTED.linesRemoved,
    );
    const usage = events.filter((e): e is UsageEvent => e.kind === 'usage');
    expect(usage.filter((u) => u.sidechain).reduce((s, u) => s + u.output, 0)).toBe(
      FIXTURE_EXPECTED.sidechainOutput,
    );
    expect(events.filter((e) => e.kind === 'apiError')).toEqual([
      expect.objectContaining({ status: 429 }),
    ]);
  });
});
