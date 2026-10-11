# burnreceipt Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An offline npm CLI (`npx burnreceipt`) that reads local Claude Code transcripts and writes a shareable thermal-receipt image of the user's agent month (plus a compact card, an activity card, SVGs, `report.html`, a terminal summary and `--json`).

**Architecture:** A linear pipeline of small modules: `discover` (list files) -> `read` (adapter turns JSONL lines into text-free Events) -> `aggregate` (pure function, Events -> `Wrapped`) -> `render` (satori element tree -> SVG -> PNG via resvg, WASM fallback) -> `output` (files, terminal, JSON). Only `adapters/`, `jsonl.ts`, `render/png.ts`, `render/all.ts`, `output.ts`, `open.ts` and `cli.ts` do I/O; everything else is a pure function with unit tests on synthetic data.

**Tech Stack:** TypeScript (strict, ESM) on Node >= 20, tsup (esbuild) single-file bundle `dist/cli.mjs`, satori + @resvg/resvg-js (+ @resvg/resvg-wasm fallback), picocolors, `node:util parseArgs`, vitest, @biomejs/biome.

**Spec:** `docs/superpowers/specs/2026-10-11-agentwrapped-design.md` (read it in full before any task). Research it relies on: `docs/research/01-transcript-format.md` (line schema, pitfalls), `docs/research/03-stack-rendering.md` (satori/resvg rules), `docs/research/poc/render-satori.mjs` (the renderer this plan starts from).

---

## Decisions this plan takes where the spec is silent or ambiguous

These are binding for every task. Each one is referenced from the task that implements it.

| # | Topic | Decision |
|---|---|---|
| D1 | Bundle file name | `dist/cli.mjs` (spec §4 and §13). Every command in this plan uses `node dist/cli.mjs`. |
| D2 | Price matching | The official table prices each model **version** differently (Opus 5.5 $4/$20, Opus 4.1 $15/$75), so a per-family price would invent numbers. Prices are keyed by **normalized model id** (exact match after stripping date suffix, `[1m]`, Bedrock/Vertex decorations). Unknown ids are **unpriced** (counted in `unpricedTokens`, shown on the receipt). Family (`opus/sonnet/haiku/fable/other`) is used only for the model mix. `fable` is added as a family because Claude Code transcripts already contain `claude-fable-5-1`. |
| D3 | Stats from the reader | `AgentAdapter.read(file, stats)` takes a mutable `SourceStats` counter object (files, lines, skippedLines, bytes) instead of returning it, and `aggregate(events, opts, source)` takes it as a third argument. Plain objects, no global state. |
| D4 | Usage event id | `UsageEvent` carries `id` (the `message.id`, or `requestId`) so `aggregate` can dedup **across files** (spec §12 safety net). `thinkingMs` is dropped (no statistic uses it). `toolResult.tool` is dropped (never filled). |
| D5 | Wrapped additions | `app.demo: boolean`, `period.startDay`/`period.endDay` (local `YYYY-MM-DD`, needed by the heatmap), `cost.planUsd: number \| null` (needed to print "YOUR PLAN"). `busiestDay` is a weekday short name (`'Thu'`), `weekdayMs[0]` is Monday. |
| D6 | Bundled deps | `satori` and `picocolors` are bundled into `dist/cli.mjs`, so they are **devDependencies**. Runtime `dependencies` are only `@resvg/resvg-js` and `@resvg/resvg-wasm` (spec §4 lists 4 runtime deps; 2 of them ship inside the bundle). |
| D7 | Extra small files | `src/bin.ts` (entry that calls `main`, so tests can import `cli.ts` without running it), `src/time.ts` (Intl timezone helpers), `src/format.ts` (number/duration formatting shared by receipt, terminal, persona), `src/errors.ts` (user-error helper shared by cli and output), `src/render/all.ts` (renders the three cards + HTML; lazily imported). |
| D8 | Edit line counts | Lines added/removed = number of lines in `new_string`/`content`/`new_source` and `old_string` (spec §7 stat 9). `structuredPatch` is **not** used in v1: it lives on a later `user` line and needs cross-line correlation; the stat is already marked APPROXIMATE (`~`). |
| D9 | `vsPlan` | `cost.totalUsd / planUsdPerMonth`, not prorated (spec §7 stat 4). README says so. |
| D10 | Streaks | `currentStreak` is alive if the last prompt day is the local day of `untilMs - 1` or the day before (no `Date.now()` inside `aggregate`). `activeDays` = distinct local days with >= 1 human prompt (same basis as the streak). |
| D11 | Interruptions | A user line starting with `[Request interrupted` is not a prompt; it yields a `phrase` event with `{ interrupt: 1 }`. |
| D12 | Assistant text dedup | Duplicated streaming lines repeat text blocks; text blocks are deduped by `message.id + sha1(text)` (in memory only). |
| D13 | `--prices` | Extends the built-in table: a rule with the same `id` replaces the built-in one; the file's `date` becomes the shown date. |
| D14 | `REPO_URL` | `https://github.com/AlessioFerrari8/burnreceipt` (the vault remote's owner, and spec §3 says the repo is renamed to `burnreceipt`). One constant; change it if the owner differs. |
| D15 | No files in period | If `discover` finds nothing modified since `sinceMs` but finds files with no time filter, the error says "no transcripts in this period, try `--all`" instead of "no transcripts at all". |

## Global Constraints

- Node `>=20`, `"type": "module"`, TypeScript `strict`, target ES2022, no DOM lib.
- One bundled file `dist/cli.mjs` (tsup: `platform: 'node'`, `target: 'node20'`, minify, shebang banner); only `@resvg/resvg-js` and `@resvg/resvg-wasm` stay external.
- Runtime `dependencies`: exactly `@resvg/resvg-js`, `@resvg/resvg-wasm`. Never add `ink`, `react`, `chalk`, `commander`, sqlite, emoji packages.
- The name `burnreceipt` appears in `src/` only inside `src/constants.ts` (`APP_NAME`, `APP_TAGLINE`, `REPO_URL`); a test enforces it.
- No network in `src/`: no `node:http`, `node:https`, `node:http2`, `node:net`, `node:tls`, `node:dgram`, `node:dns`, no `fetch(`, `XMLHttpRequest`, `WebSocket` (not even in comments); `node:child_process` only in `src/open.ts`. Tests enforce it.
- Privacy boundary: no raw transcript text leaves `src/adapters/claude-code.ts`. Default output (image, terminal, JSON, HTML) never contains prompt text, paths, project names, MCP server names, branches, cwd. `--include-names` reveals only project names and MCP server names.
- Reads only `<claudeDir>/projects/**/*.jsonl`; never `history.jsonl`, `stats-cache.json`, `settings*.json`, `.credentials*`. Writes only inside `--out`.
- Cards in English, no emoji. Fonts: JetBrains Mono 400/700, Space Grotesk 700, WOFF (not WOFF2), loaded from `fonts/` next to the program; `loadSystemFonts: false`; satori `loadAdditionalAsset` returns `[]`.
- satori rules from the PoC: flexbox only, `boxSizing: 'border-box'` on every sized element, box-shadow blur <= 24 px, no other blur.
- Colors (spec §8.2, verbatim): background `#0D0B1A -> #2E1054`; hero gradient `#F0ABFC -> #67E8F9`; stamp `#E11D48`; paper `#F4F1E8`; ink `#17161A`; muted ink `#6B6872`. No Claude orange, no Anthropic/Spotify logos.
- Receipt text lines are <= 40 columns (`RECEIPT_COLS`); terminal box is exactly 60 columns.
- Defaults: last 30 days, idle threshold 5 min, output folder `./burnreceipt/`, timezone = system.
- Exit codes: 0 ok, 1 user error, 2 internal error. Warnings on stderr, data on stdout.
- Prices: copied from the official Anthropic pricing page with the snapshot date; unknown models "unpriced"; the receipt says "API-equivalent estimate, not a bill" and "prices as of <date> (approx.)".
- Readability (spec §5.1): few small files, pure functions, no classes, no complex generics, options are plain objects; every file starts with a 3-5 line `What/Why` comment; every magic number has a comment with its origin; comments in English explain WHY.
- Tests: vitest; fixtures are synthetic and generated by code (`test/helpers/fixture.ts`); no test ever reads the real `~/.claude`. Agents executing this plan never run the CLI without `--demo` or a fixture `--claude-dir` (the real-data check is an author-only step, Task 20 Step 7).
- Git: commit only the files listed in the task (`git add <paths>`; never `git add .`/`-A`). Commit messages: Conventional Commits in English, short, capitalized type, no scope: `Feat: ...`, `Fix: ...`, `Docs: ...`, `Chore: ...`, `Test: ...`. **No AI attribution of any kind** (no `Co-Authored-By`, no "Generated with"). Never push, never `npm publish`.

## Review Focus

Failure modes real users will hit that are easy to miss. Each line names the expected behavior and the test that pins it.

1. **Empty `~/.claude/projects`** (or folder missing, or wrong `CLAUDE_CONFIG_DIR`): exit 1, message shows the searched path, mentions `--claude-dir`/`CLAUDE_CONFIG_DIR`, "Claude Code only for now", and suggests `--demo`. Pinned by Task 16 `exits 1 with a clear message when there are no transcripts`.
2. **No transcripts in the last 30 days** (files exist but are older): exit 1, says which period was searched and suggests `--all` (D15). Pinned by Task 16 `suggests --all when transcripts exist only outside the period` and `exits 1 when files exist but no event is in the period`.
3. **Corrupt line / truncated last line of a live file**: skipped and counted in `source.skippedLines`, never a crash; warning only above 1%. Pinned by Task 2 `yields a final line that has no trailing newline`, Task 8 `read() on the fixture tree ... counts skipped lines`, Task 9 `warns when more than 1% of lines were skipped`.
4. **U+2028 raw inside a JSON string**: line is split only on `0x0A`, parses fine. Pinned by Task 2 `does not split on U+2028` and Task 8 (the `m3` usage with U+2028 text is counted: `unpricedTokens === 55`).
5. **Duplicated streaming assistant lines** (same `message.id`, growing `output_tokens`, one block per line, plus a resumed duplicate): tokens counted once with the max output; `tool_use` and text blocks counted once. Pinned by Task 8 `dedups usage by message id keeping the max output`, `counts a tool_use once even if its line is duplicated`, Task 9 `dedups the same message id across files`, and the fixture totals (output 1850, naive sum 3000).
6. **`<synthetic>` lines**: zero tokens, never priced, counted as API errors (429 = rate limit). Pinned by Task 8 `turns <synthetic> lines into apiError events`.
7. **Subagent files** (`<session>/subagents/agent-*.jsonl`): included in tokens/cost/tools, flagged sidechain, never counted as human prompts. Pinned by Task 8 `discover() lists only jsonl under projects/`, `ignores human-looking prompts in sidechains`, and Task 9 subagent share `300/1850`.
8. **Windows paths** (`C:\work\acme\src\app.ts`, `%USERPROFILE%\.claude`, `start` for `--open`): extension extracted, path never output; config dir built with `path.join`. Pinned by Task 8 `fileExtension handles Windows and POSIX paths`, Task 15 `defaults --claude-dir to <home>/.claude`, Task 16 `openCommand uses cmd /c start on win32`.
9. **A 0-token month** (prompts but no usage, or only `<synthetic>` errors): no `NaN`/`Infinity`/`undefined` anywhere, cost `$0.00`, images still render. Pinned by Task 9 `handles a month with zero tokens`, Task 12 `zero month has no NaN and renders`, Task 13 `activity card renders a zero month`, Task 14 `zero month prints without NaN`.
10. **Absurdly long project names** with `--include-names`: receipt lines stay <= 40 columns, terminal box stays 60 columns. Pinned by Task 12 `keeps every line within 40 columns even with a 300-char project name`, Task 14 `box stays 60 columns with very long names`.
11. **Locale / timezone boundaries** (UTC+13 Auckland, DST start, a 23:30 UTC prompt that is 01:30 in Rome, `--month` in a non-UTC zone, non-English system locale): day keys, hours, late-night sessions and month bounds follow `--tz`; number formatting is fixed `en-US`. Pinned by Task 3 `localMidnight is correct on a DST start day`, Task 9 `counts a late-night session in Europe/Rome but not in UTC`, Task 15 `--month uses local midnight of the given timezone`, Task 6 `formatCount ignores the system locale`.
12. **Price lookup for an unknown model** (`claude-unknown-9`, a future `claude-opus-5-6`, Bedrock/Vertex ids): unknown -> unpriced + warning + receipt line `+ N tokens unpriced`; decorated known ids still match. Pinned by Task 4 `returns null for unknown models` / `normalizes Bedrock, Vertex, dated and [1m] ids`, Task 9 `prices the fixture and reports unpriced tokens`, Task 12 `prints the unpriced line`.
13. **Privacy defaults and offline guarantee**: `--json`, image text, HTML and terminal contain no prompt text, paths, project or MCP names by default; nothing touches the network. Pinned by Task 8 `emits no raw text`, Task 9 `hides project and MCP names unless includeNames`, Task 16 `--json output contains no private strings`, Task 17 static + dynamic offline tests, Task 19 CI `unshare -n` job.

---

## File Structure

```
package.json  tsconfig.json  tsup.config.ts  biome.json  vitest.config.ts  .gitignore
LICENSE  README.md  SECURITY.md
fonts/        JetBrainsMono-400.woff JetBrainsMono-700.woff SpaceGrotesk-700.woff LICENSE-JetBrainsMono.txt LICENSE-SpaceGrotesk.txt
src/
  constants.ts            names, URLs, defaults (the only file containing the app name)
  types.ts                all shared types (Event, Wrapped, Options, AgentAdapter, PriceTable...)
  errors.ts               userError()/isUserError(): exit-code-1 errors
  jsonl.ts                splitLines(): Buffer split on 0x0A, size-capped
  time.ts                 Intl timezone helpers (localParts, localMidnight, addDays...)
  active-time.ts          activeGaps()/activeMs(): gap-based active time [pure]
  prices.ts               dated official price table + cost [pure]
  vocab.ts                fixed word lists + counters [pure]
  format.ts               formatDuration/Count/Usd/Pct, truncate [pure]
  persona.ts              persona rules [pure]
  adapters/claude-code.ts discover() + read() + lineToEvents() (privacy boundary)
  aggregate.ts            (events, opts, source) -> Wrapped [pure]
  demo.ts                 seeded fake events for --demo [pure]
  render/h.ts             h() element helper + svgPolygon()
  render/theme.ts         colors, sizes, font names
  render/png.ts           fonts, satori -> SVG, resvg native -> wasm fallback
  render/receipt.ts       receiptLines() [pure] + receiptCard()
  render/activity.ts      heatmapRows() [pure] + activityCard()
  render/html.ts          reportHtml() [pure]
  render/all.ts           renderAll(): 3 cards + HTML (lazy-imported by cli)
  term.ts                 summary() for the terminal [pure]
  output.ts               writeOutputs(): all-or-nothing write into --out
  open.ts                 openCommand()/openFile() (only child_process user)
  cli.ts                  parseCli() [pure], main(), collectEvents(), dryRunText()
  bin.ts                  entry: process.exitCode = await main(argv)
test/
  helpers/sample-wrapped.ts  sampleWrapped(), zeroWrapped()
  helpers/fixture.ts         synthetic ~/.claude tree + FIXTURE_EXPECTED
  helpers/pipeline.ts        testOptions(), readEvents(), tmpDir(), pngSize()
  *.test.ts                  one per module + cli-run, offline-static, offline-dynamic
docs/assets/                 receipt.png receipt-compact.png activity.png (from --demo)
docs/REWRITE-GUIDE.md  docs/demo.tape
.github/workflows/ci.yml  .github/workflows/release.yml  .github/ISSUE_TEMPLATE/bug_report.md
```

## Task graph and parallelism

| # | Task | Depends on | Parallel-safe |
|---|---|---|---|
| 1 | Scaffold, constants, types, sample Wrapped | - | no (everything needs it) |
| 2 | JSONL line splitter | 1 | yes |
| 3 | Time helpers + active time | 1 | yes |
| 4 | Official price table | 1 | yes |
| 5 | Vocabulary + counters | 1 | yes |
| 6 | Formatting + persona | 1 | yes |
| 7 | Synthetic fixture generator | 1 | yes |
| 8 | Claude Code adapter | 2, 5, 7 | yes (with 9-15 not depending on it) |
| 9 | Aggregate | 3, 4, 5, 6, 8 | yes (with 10-15) |
| 10 | Demo events | 9 | yes |
| 11 | Render core (fonts, h, theme, png) | 1 | yes |
| 12 | Receipt | 6, 11 | yes |
| 13 | Activity card + report.html | 3, 6, 11 | yes |
| 14 | Terminal summary | 6 | yes |
| 15 | CLI argument parsing | 3 | yes |
| 16 | Pipeline, output, open, build | 2-15 | no |
| 17 | Offline enforcement tests | 16 | yes (with 18, 19) |
| 18 | README, SECURITY, REWRITE-GUIDE, demo assets | 16 | yes (with 17, 19) |
| 19 | Release prep: CI, workflows, package metadata | 16 | yes (with 17, 18) |
| 20 | Whole-repo verification | all | no |

**Parallel waves** (each task in a wave touches a disjoint set of files; tasks never edit a file created by another task in the same wave):
- Wave A (after 1): 2, 3, 4, 5, 6, 7, 11, 15. Task 14 can join as soon as 6 is done.
- Wave B: 8 (after 2, 5, 7) alongside 12, 13 (after 3, 6, 11) and 14 (after 6).
- Wave C: 9 (after 8, 3, 4, 6), then 10.
- Wave D: 16 alone (it edits `src/cli.ts` from Task 15 and wires everything).
- Wave E: 17, 18, 19 in parallel (17 = `test/offline-*`; 18 = docs/assets/README; 19 = `.github/` + `package.json`). Only 19 edits `package.json`.
- Shared files that must never be edited by two parallel tasks: `package.json` (Tasks 1, 19), `src/constants.ts` and `src/types.ts` (Task 1 only; later tasks must not edit them; if a task finds it needs a new constant/type, stop and report), `src/cli.ts` (Tasks 15 then 16), `test/helpers/pipeline.ts` (Task 9 only).

---

### Task 1: Scaffold, constants, types, sample Wrapped

**Files:**
- Create: `package.json`, `tsconfig.json`, `biome.json`, `vitest.config.ts`
- Modify: `.gitignore`
- Create: `src/constants.ts`, `src/types.ts`
- Create: `test/helpers/sample-wrapped.ts`, `test/constants.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces (every later task imports these verbatim):

```ts
// src/constants.ts
export const APP_NAME: string;            // 'burnreceipt'
export const APP_TAGLINE: string;         // 'your agent month, itemized'
export const REPO_URL: string;
export const VERSION: string;             // '0.1.0', equals package.json version
export const DISCLAIMER: string;          // 'Not affiliated with Anthropic.'
export const DEFAULT_DAYS: number;        // 30
export const MAX_DAYS: number;            // 3650
export const DEFAULT_IDLE_MS: number;     // 300_000
export const DAY_MS: number;              // 86_400_000
export const RETENTION_DAYS: number;      // 30
export const NIGHT_END_HOUR: number;      // 5  (night = 00:00-04:59)
export const MAX_LINE_BYTES: number;      // 64 MiB
export const CHUNK_BYTES: number;         // 1 MiB
export const CHARS_PER_TOKEN: number;     // 4
export const RECEIPT_COLS: number;        // 40
export const SKIPPED_WARN_RATIO: number;  // 0.01
export const DEFAULT_OUT_DIR: string;     // APP_NAME

// src/types.ts
export type CounterId = 'continue' | 'yes' | 'please' | 'thanks' | 'interrupt' | 'absolutelyRight';
export const COUNTER_IDS: CounterId[];
export type Counters = Partial<Record<CounterId, number>>;
export interface TickEvent { kind: 'tick'; ts: number; session: string }
export interface UsageEvent { kind: 'usage'; ts: number; session: string; project: string; sidechain: boolean; id: string; model: string; input: number; output: number; cacheWrite5m: number; cacheWrite1h: number; cacheRead: number }
export interface ToolEvent { kind: 'tool'; ts: number; session: string; project: string; sidechain: boolean; name: string; mcpServer?: string; fileExt?: string; fileKey?: string; linesAdded?: number; linesRemoved?: number }
export interface ToolResultEvent { kind: 'toolResult'; ts: number; session: string; isError: boolean }
export interface PromptEvent { kind: 'prompt'; ts: number; session: string; project: string; chars: number; words: number; counters: Counters }
export interface PhraseEvent { kind: 'phrase'; ts: number; session: string; counters: Counters }
export interface ApiErrorEvent { kind: 'apiError'; ts: number; session: string; status?: number }
export type Event = TickEvent | UsageEvent | ToolEvent | ToolResultEvent | PromptEvent | PhraseEvent | ApiErrorEvent;
export type ModelFamily = 'opus' | 'sonnet' | 'haiku' | 'fable' | 'other';
export interface ModelPrice { in: number; out: number; cw5m: number; cw1h: number; cr: number }
export interface PriceRule { id: string; price: ModelPrice; longPrompt?: { overTokens: number; price: ModelPrice } }
export interface PriceTable { date: string; source: string; rules: PriceRule[] }
export interface Options { sinceMs: number; untilMs: number; idleMs: number; tz: string; includeNames: boolean; planUsdPerMonth?: number; prices: PriceTable; demo: boolean }
export interface SourceFile { path: string; size: number; mtimeMs: number; projectKey: string; isSubagent: boolean }
export interface DiscoverOptions { configDir: string; sinceMs: number }
export interface SourceStats { files: number; lines: number; skippedLines: number; bytes: number }
export interface AgentAdapter { id: string; displayName: string; discover(opts: DiscoverOptions): Promise<SourceFile[]>; read(file: SourceFile, stats: SourceStats): AsyncIterable<Event> }
export interface SessionStats { id: string; project: string; startMs: number; endMs: number; activeMs: number; prompts: number; outputTokens: number; toolCalls: number }
export interface Wrapped { /* full shape in Step 6 */ }
```

- [ ] **Step 1: Write `package.json` (no dependencies yet)**

```json
{
  "name": "burnreceipt",
  "version": "0.1.0",
  "description": "Your coding-agent month, itemized as a receipt. 100% offline.",
  "type": "module",
  "bin": { "burnreceipt": "dist/cli.mjs" },
  "files": ["dist", "fonts", "LICENSE", "README.md"],
  "engines": { "node": ">=20" },
  "license": "MIT",
  "scripts": {
    "build": "tsup",
    "test": "vitest run",
    "typecheck": "tsc --noEmit",
    "lint": "biome check src test",
    "format": "biome check --write src test"
  }
}
```

- [ ] **Step 2: Install dependencies**

Run:
```bash
cd /home/alessio/Documents/HackClub/AgentWrapped_AI
npm install @resvg/resvg-js@^2.6.2 @resvg/resvg-wasm@^2.6.2
npm install -D satori@^0.47.1 picocolors@^1.1.1 typescript@^5 tsup@^8 vitest@^3 @biomejs/biome@^2 @types/node@^20 @fontsource/jetbrains-mono@^5 @fontsource/space-grotesk@^5
```
Expected: `added N packages`, exit 0, `package-lock.json` created. `satori` and `picocolors` are devDependencies on purpose (D6: they are bundled into `dist/cli.mjs`).

- [ ] **Step 3: Write `tsconfig.json`, `biome.json`, `vitest.config.ts`, update `.gitignore`**

`tsconfig.json`:
```json
{
  "compilerOptions": {
    "target": "ES2022",
    "lib": ["ES2022"],
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "strict": true,
    "noEmit": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "resolveJsonModule": true,
    "types": ["node"]
  },
  "include": ["src", "test", "tsup.config.ts", "vitest.config.ts"]
}
```

`biome.json`:
```json
{
  "formatter": { "indentStyle": "space", "indentWidth": 2, "lineWidth": 100 },
  "javascript": { "formatter": { "quoteStyle": "single" } },
  "linter": { "enabled": true, "rules": { "recommended": true } }
}
```

`vitest.config.ts`:
```ts
import { defineConfig } from 'vitest/config';

// Render tests rasterize real 1080x1920 PNGs (~0.5 s each, ~2 s with WASM), so the default 5 s is too short.
export default defineConfig({
  test: { include: ['test/**/*.test.ts'], testTimeout: 60_000 },
});
```

`.gitignore` (replace the whole file):
```
node_modules/
dist/
burnreceipt/
*.tgz
coverage/
```

- [ ] **Step 4: Write the failing test `test/constants.test.ts`**

```ts
import { readFileSync, readdirSync, statSync } from 'node:fs';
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
```

- [ ] **Step 5: Run the test to see it fail**

Run: `npx vitest run test/constants.test.ts`
Expected: FAIL with `Failed to resolve import "../src/constants"`.

- [ ] **Step 6: Write `src/constants.ts` and `src/types.ts`**

`src/constants.ts`:
```ts
/**
 * What: every name, URL and default number the app uses.
 * Why: renaming the project must be a one-file change (spec §3), and every
 * magic number needs a visible origin. Nothing else in src/ may contain the
 * app name (test/constants.test.ts enforces it).
 */

export const APP_NAME = 'burnreceipt';
export const APP_TAGLINE = 'your agent month, itemized';
export const REPO_URL = 'https://github.com/AlessioFerrari8/burnreceipt';
// Must equal package.json "version" (checked by test/constants.test.ts).
export const VERSION = '0.1.0';
export const DISCLAIMER = 'Not affiliated with Anthropic.';

// Claude Code deletes transcripts after cleanupPeriodDays (default 30), so a month is what most users have.
export const DEFAULT_DAYS = 30;
export const MAX_DAYS = 3650;
export const RETENTION_DAYS = 30;
// Research 01 §4: a 5 minute idle cut gave 70.6 h; results are stable between 2 and 10 minutes.
export const DEFAULT_IDLE_MS = 5 * 60_000;
export const DAY_MS = 86_400_000;
// "Late night" is 00:00-04:59 local time (spec §7 stat 8 and persona rule 1).
export const NIGHT_END_HOUR = 5;

// Research 03: 1 MiB chunks + manual split on 0x0A = ~2.7 s/GB; a single line above 64 MiB is skipped (spec §12).
export const CHUNK_BYTES = 1024 * 1024;
export const MAX_LINE_BYTES = 64 * 1024 * 1024;
// Rough English average; used only for "the model wrote N times more than you".
export const CHARS_PER_TOKEN = 4;
// Monospace receipt width: 40 columns of JetBrains Mono at 26 px fit the 800 px paper (spec §8.3).
export const RECEIPT_COLS = 40;
// Warn about unreadable lines only above 1% (spec §12): one truncated live line is normal.
export const SKIPPED_WARN_RATIO = 0.01;
export const DEFAULT_OUT_DIR = APP_NAME;
```

`src/types.ts`:
```ts
/**
 * What: every shared type of the app, in one file.
 * Why: the pipeline is discover -> read -> aggregate -> render, and these types
 * are the contracts between the stages. Event carries no free text: that is
 * the privacy boundary (spec §5.3), visible right here in the types.
 */

/** Fixed-vocabulary habit counters (spec §7 stat 11). Never arbitrary phrases. */
export type CounterId = 'continue' | 'yes' | 'please' | 'thanks' | 'interrupt' | 'absolutelyRight';
export const COUNTER_IDS: CounterId[] = ['continue', 'yes', 'please', 'thanks', 'interrupt', 'absolutelyRight'];
export type Counters = Partial<Record<CounterId, number>>;

/** Any timestamped line not covered by another kind: feeds active time only. */
export interface TickEvent { kind: 'tick'; ts: number; session: string }
/** One per message id (deduped, the streaming line with the max output_tokens). ts = epoch ms UTC. */
export interface UsageEvent {
  kind: 'usage'; ts: number; session: string; project: string; sidechain: boolean;
  id: string; model: string;
  input: number; output: number; cacheWrite5m: number; cacheWrite1h: number; cacheRead: number;
}
/** name is normalized: Task -> Agent, mcp__server__tool -> 'mcp'. fileKey is a hash, never the path. */
export interface ToolEvent {
  kind: 'tool'; ts: number; session: string; project: string; sidechain: boolean;
  name: string; mcpServer?: string; fileExt?: string; fileKey?: string;
  linesAdded?: number; linesRemoved?: number;
}
export interface ToolResultEvent { kind: 'toolResult'; ts: number; session: string; isError: boolean }
/** A prompt typed by a human (rule in spec §7 stat 10). Only lengths and counters survive. */
export interface PromptEvent {
  kind: 'prompt'; ts: number; session: string; project: string;
  chars: number; words: number; counters: Counters;
}
/** Counter-only event: assistant phrases ("you're absolutely right") and interruptions. */
export interface PhraseEvent { kind: 'phrase'; ts: number; session: string; counters: Counters }
/** `<synthetic>` assistant lines: rate limits (429), server errors. */
export interface ApiErrorEvent { kind: 'apiError'; ts: number; session: string; status?: number }

export type Event =
  | TickEvent | UsageEvent | ToolEvent | ToolResultEvent | PromptEvent | PhraseEvent | ApiErrorEvent;

export type ModelFamily = 'opus' | 'sonnet' | 'haiku' | 'fable' | 'other';
/** USD per million tokens, same columns as the official pricing table. */
export interface ModelPrice { in: number; out: number; cw5m: number; cw1h: number; cr: number }
/** longPrompt: a different price when the prompt (input + cache) exceeds overTokens (Haiku 5.5). */
export interface PriceRule { id: string; price: ModelPrice; longPrompt?: { overTokens: number; price: ModelPrice } }
export interface PriceTable { date: string; source: string; rules: PriceRule[] }

export interface Options {
  sinceMs: number; untilMs: number;   // period [since, until)
  idleMs: number;                     // gaps longer than this are not active time
  tz: string;                         // IANA timezone for hours/days/streaks
  includeNames: boolean;              // opt-in: project and MCP server names in the output
  planUsdPerMonth?: number;           // --plan
  prices: PriceTable;
  demo: boolean;                      // fake data: the receipt says DEMO DATA
}

export interface SourceFile { path: string; size: number; mtimeMs: number; projectKey: string; isSubagent: boolean }
export interface DiscoverOptions { configDir: string; sinceMs: number }
/** Mutable counters filled while reading (D3). */
export interface SourceStats { files: number; lines: number; skippedLines: number; bytes: number }

export interface AgentAdapter {
  id: string;
  displayName: string;
  /** List the files this adapter WOULD read (stat only, no content). Powers --dry-run/--list-files. */
  discover(opts: DiscoverOptions): Promise<SourceFile[]>;
  /** Stream normalized events from one file. Must never yield raw text. */
  read(file: SourceFile, stats: SourceStats): AsyncIterable<Event>;
}

export interface SessionStats {
  id: string; project: string;        // project = alias ("Project A") unless includeNames
  startMs: number; endMs: number;
  activeMs: number;                   // gap-based within the session
  prompts: number; outputTokens: number; toolCalls: number;
}

export interface Wrapped {
  app: { name: string; version: string; demo: boolean };
  period: {
    sinceMs: number; untilMs: number; label: string;
    startDay: string; endDay: string;  // local YYYY-MM-DD, inclusive
    firstEventMs: number | null; retentionLimited: boolean;
  };
  source: SourceStats;
  activeMs: number;
  wallClockMs: number;
  sessions: { count: number; longest: SessionStats | null; medianActiveMs: number };
  prompts: { count: number; medianChars: number; typedChars: number };
  tokens: { input: number; output: number; cacheWrite: number; cacheRead: number; outputPerTypedToken: number | null };
  models: { family: ModelFamily; share: number; output: number; costUsd: number | null }[];
  cost: { totalUsd: number; unpricedTokens: number; priceTableDate: string; planUsd: number | null; vsPlan: number | null };
  tools: {
    top: { name: string; calls: number }[]; total: number; errorRate: number;
    mcp: { servers: number; calls: number; names?: string[] };
  };
  subagents: { calls: number; share: number };
  edits: { linesAdded: number; linesRemoved: number; files: number; languages: { ext: string; share: number }[] };
  rhythm: {
    hourMs: number[];                 // 24 entries, local hour
    weekdayMs: number[];              // 7 entries, index 0 = Monday
    dayMs: Record<string, number>;    // local 'YYYY-MM-DD' -> active ms, keys sorted
    busiestHour: number; busiestDay: string; lateNightSessions: number;
    longestStreak: number; currentStreak: number; activeDays: number;
  };
  counters: Record<CounterId, number>;
  apiErrors: { total: number; rateLimits: number };
  projects: { count: number; top?: { name: string; activeMs: number }[] };
  persona: { title: string; reason: string };
  warnings: string[];
}
```

- [ ] **Step 7: Write `test/helpers/sample-wrapped.ts`**

Hand-written Wrapped objects so render/terminal tasks can run in parallel with the aggregate task.

```ts
/**
 * What: two hand-written Wrapped objects: a realistic month and a zero-token month.
 * Why: render and terminal tests must not depend on the parser or aggregate,
 * so those tasks can be built and tested in parallel.
 */
import { APP_NAME, VERSION } from '../../src/constants';
import type { Wrapped } from '../../src/types';

const HOUR = 3_600_000;
const MIN = 60_000;

export function sampleWrapped(): Wrapped {
  const dayMs: Record<string, number> = {};
  for (let d = 12; d <= 30; d++) dayMs[`2026-09-${d}`] = ((d * 7) % 5) * HOUR;
  for (let d = 1; d <= 11; d++) dayMs[`2026-10-${String(d).padStart(2, '0')}`] = ((d * 3) % 6) * HOUR;
  return {
    app: { name: APP_NAME, version: VERSION, demo: false },
    period: {
      sinceMs: Date.parse('2026-09-12T00:00:00Z'), untilMs: Date.parse('2026-10-12T00:00:00Z'),
      label: '2026-09-12 .. 2026-10-11', startDay: '2026-09-12', endDay: '2026-10-11',
      firstEventMs: Date.parse('2026-09-12T08:03:00Z'), retentionLimited: false,
    },
    source: { files: 577, lines: 111_700, skippedLines: 14, bytes: 622_000_000 },
    activeMs: 70 * HOUR + 36 * MIN,
    wallClockMs: 29 * 24 * HOUR,
    sessions: {
      count: 118,
      longest: {
        id: 's-longest', project: 'Project A',
        startMs: Date.parse('2026-10-03T09:00:00Z'), endMs: Date.parse('2026-10-03T17:40:00Z'),
        activeMs: 6 * HOUR + 12 * MIN, prompts: 61, outputTokens: 1_200_000, toolCalls: 2_400,
      },
      medianActiveMs: 17 * MIN,
    },
    prompts: { count: 543, medianChars: 58, typedChars: 153_000 },
    tokens: { input: 1_900_000, output: 11_700_000, cacheWrite: 98_000_000, cacheRead: 2_970_000_000, outputPerTypedToken: 305.9 },
    models: [
      { family: 'opus', share: 0.61, output: 7_137_000, costUsd: 1100 },
      { family: 'sonnet', share: 0.33, output: 3_861_000, costUsd: 420 },
      { family: 'haiku', share: 0.06, output: 702_000, costUsd: 32 },
    ],
    cost: { totalUsd: 1552, unpricedTokens: 0, priceTableDate: '2026-10-11', planUsd: null, vsPlan: null },
    tools: {
      top: [
        { name: 'Bash', calls: 14_000 }, { name: 'Edit', calls: 3_100 }, { name: 'Read', calls: 2_500 },
        { name: 'Agent', calls: 375 }, { name: 'mcp', calls: 120 },
      ],
      total: 21_200, errorRate: 0.028, mcp: { servers: 2, calls: 120 },
    },
    subagents: { calls: 375, share: 0.42 },
    edits: {
      linesAdded: 158_000, linesRemoved: 9_400, files: 640,
      languages: [
        { ext: 'ts', share: 0.54 }, { ext: 'java', share: 0.2 }, { ext: 'py', share: 0.12 },
        { ext: 'css', share: 0.08 }, { ext: 'rs', share: 0.06 },
      ],
    },
    rhythm: {
      hourMs: Array.from({ length: 24 }, (_, h) => (h >= 9 ? ((h % 5) + 1) * HOUR : h < 3 ? HOUR : 0)),
      weekdayMs: [12, 11, 9, 14, 10, 8, 6].map((x) => x * HOUR),
      dayMs, busiestHour: 22, busiestDay: 'Thu', lateNightSessions: 9,
      longestStreak: 26, currentStreak: 26, activeDays: 27,
    },
    counters: { continue: 87, yes: 30, please: 12, thanks: 9, interrupt: 12, absolutelyRight: 41 },
    apiErrors: { total: 75, rateLimits: 5 },
    projects: { count: 11 },
    persona: { title: 'Night Owl', reason: '31% of your active time was between midnight and 5am' },
    warnings: [],
  };
}

/** A month with one prompt and no tokens at all: every division must survive zeros. */
export function zeroWrapped(): Wrapped {
  const w = sampleWrapped();
  return {
    ...w,
    source: { files: 1, lines: 2, skippedLines: 0, bytes: 300 },
    activeMs: 0, wallClockMs: 0,
    sessions: { count: 1, longest: { ...(w.sessions.longest as NonNullable<Wrapped['sessions']['longest']>), activeMs: 0, prompts: 1, outputTokens: 0, toolCalls: 0 }, medianActiveMs: 0 },
    prompts: { count: 1, medianChars: 5, typedChars: 5 },
    tokens: { input: 0, output: 0, cacheWrite: 0, cacheRead: 0, outputPerTypedToken: 0 },
    models: [],
    cost: { totalUsd: 0, unpricedTokens: 0, priceTableDate: '2026-10-11', planUsd: null, vsPlan: null },
    tools: { top: [], total: 0, errorRate: 0, mcp: { servers: 0, calls: 0 } },
    subagents: { calls: 0, share: 0 },
    edits: { linesAdded: 0, linesRemoved: 0, files: 0, languages: [] },
    rhythm: {
      hourMs: new Array(24).fill(0), weekdayMs: new Array(7).fill(0), dayMs: {},
      busiestHour: 0, busiestDay: 'Mon', lateNightSessions: 0, longestStreak: 1, currentStreak: 0, activeDays: 1,
    },
    counters: { continue: 0, yes: 0, please: 0, thanks: 0, interrupt: 0, absolutelyRight: 0 },
    apiErrors: { total: 0, rateLimits: 0 },
    projects: { count: 1 },
    persona: { title: 'Steady Hand', reason: 'No extremes: a steady month with the agent' },
  };
}
```

- [ ] **Step 8: Run tests, typecheck, lint**

Run:
```bash
npx vitest run test/constants.test.ts && npm run typecheck && npm run format && npm run lint
```
Expected: `4 passed`; `tsc` prints nothing and exits 0; `biome check` reports `Checked N files` with no errors. If biome reports only formatting/style fixes, `npm run format` already applied them; re-run `npm run lint` until it exits 0.

- [ ] **Step 9: Commit**

```bash
git add package.json package-lock.json tsconfig.json biome.json vitest.config.ts .gitignore src/constants.ts src/types.ts test/helpers/sample-wrapped.ts test/constants.test.ts
git commit -m "Chore: Scaffold project with shared types and constants"
```

---

### Task 2: JSONL line splitter

**Files:**
- Create: `src/jsonl.ts`
- Test: `test/jsonl.test.ts`

**Interfaces:**
- Consumes: `CHUNK_BYTES`, `MAX_LINE_BYTES` from `src/constants.ts`; `SourceStats` from `src/types.ts`.
- Produces:
```ts
export function splitLines(
  path: string, sizeLimit: number, stats: SourceStats,
  chunkBytes?: number, maxLineBytes?: number,
): AsyncGenerator<string>;
// Increments stats.bytes (bytes read), stats.lines (non-blank lines seen, including oversize),
// stats.skippedLines (oversize lines only; JSON errors are counted by the adapter).
```

- [ ] **Step 1: Write the failing test `test/jsonl.test.ts`**

```ts
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { splitLines } from '../src/jsonl';
import type { SourceStats } from '../src/types';

const newStats = (): SourceStats => ({ files: 0, lines: 0, skippedLines: 0, bytes: 0 });

function fileWith(content: string | Buffer): { path: string; size: number } {
  const dir = mkdtempSync(join(tmpdir(), 'br-jsonl-'));
  const path = join(dir, 'f.jsonl');
  writeFileSync(path, content);
  return { path, size: Buffer.byteLength(content) };
}

async function collect(path: string, size: number, stats = newStats(), chunk?: number, max?: number) {
  const out: string[] = [];
  for await (const line of splitLines(path, size, stats, chunk, max)) out.push(line);
  return { out, stats };
}

describe('splitLines', () => {
  it('splits on newline and skips blank lines', async () => {
    const f = fileWith('{"a":1}\n\n{"a":2}\n');
    const { out, stats } = await collect(f.path, f.size);
    expect(out).toEqual(['{"a":1}', '{"a":2}']);
    expect(stats.lines).toBe(2);
    expect(stats.bytes).toBe(f.size);
  });

  it('yields a final line that has no trailing newline (truncated live file)', async () => {
    const f = fileWith('{"a":1}\n{"type":"user","timest');
    const { out } = await collect(f.path, f.size);
    expect(out).toEqual(['{"a":1}', '{"type":"user","timest']);
  });

  it('does not split on U+2028 inside a JSON string (the Node readline bug)', async () => {
    const f = fileWith('{"t":"one\u2028two"}\n{"t":"x"}\n');
    const { out } = await collect(f.path, f.size);
    expect(out).toHaveLength(2);
    expect(JSON.parse(out[0]).t).toBe('one\u2028two');
  });

  it('reassembles multi-byte characters split across chunk boundaries', async () => {
    const text = '{"t":"caffè ☕ 🦀 naïve"}\n{"t":"ok"}\n';
    const f = fileWith(text);
    const { out } = await collect(f.path, f.size, newStats(), 3);
    expect(out.map((l) => JSON.parse(l).t)).toEqual(['caffè ☕ 🦀 naïve', 'ok']);
  });

  it('reads only up to sizeLimit (a file that grows during the scan)', async () => {
    const f = fileWith('{"a":1}\n{"a":2}\n{"a":3}\n');
    const { out } = await collect(f.path, 8);
    expect(out).toEqual(['{"a":1}']);
  });

  it('skips and counts a line longer than maxLineBytes', async () => {
    const f = fileWith(`{"a":"${'x'.repeat(50)}"}\n{"a":1}\n`);
    const { out, stats } = await collect(f.path, f.size, newStats(), 16, 20);
    expect(out).toEqual(['{"a":1}']);
    expect(stats.skippedLines).toBe(1);
    expect(stats.lines).toBe(2);
  });

  it('handles an empty file', async () => {
    const f = fileWith('');
    const { out, stats } = await collect(f.path, 0);
    expect(out).toEqual([]);
    expect(stats.lines).toBe(0);
  });

  it('tolerates CRLF line endings', async () => {
    const f = fileWith('{"a":1}\r\n{"a":2}\r\n');
    const { out } = await collect(f.path, f.size);
    expect(out.map((l) => JSON.parse(l).a)).toEqual([1, 2]);
  });
});
```

- [ ] **Step 2: Run the test to see it fail**

Run: `npx vitest run test/jsonl.test.ts`
Expected: FAIL with `Failed to resolve import "../src/jsonl"`.

- [ ] **Step 3: Write `src/jsonl.ts`**

```ts
/**
 * What: streams the lines of a (possibly huge) JSONL file as strings.
 * Why: Node's readline also splits on U+2028/U+2029, which appear raw inside
 * JSON strings in real transcripts (research 01 §3.10), and readFileSync would
 * blow up on GB-sized histories. So we read 1 MiB chunks and split on byte 0x0A only.
 */
import { open } from 'node:fs/promises';
import { CHUNK_BYTES, MAX_LINE_BYTES } from './constants';
import type { SourceStats } from './types';

const NEWLINE = 0x0a;

export async function* splitLines(
  path: string,
  sizeLimit: number,
  stats: SourceStats,
  chunkBytes = CHUNK_BYTES,
  maxLineBytes = MAX_LINE_BYTES,
): AsyncGenerator<string> {
  const file = await open(path, 'r');
  try {
    // Pieces of the current line. We keep bytes, not strings, and decode once per
    // line, so a multi-byte UTF-8 character split across two chunks is not broken.
    let pieces: Buffer[] = [];
    let pieceBytes = 0;
    let tooLong = false;

    const addPiece = (bytes: Buffer): void => {
      if (bytes.length === 0 || tooLong) return;
      pieceBytes += bytes.length;
      if (pieceBytes > maxLineBytes) {
        tooLong = true; // keep reading to the next newline, but stop storing
        pieces = [];
        return;
      }
      pieces.push(Buffer.from(bytes)); // copy: the read buffer is reused for the next chunk
    };

    const finishLine = (): string | null => {
      const wasTooLong = tooLong;
      const text = wasTooLong ? '' : Buffer.concat(pieces).toString('utf8');
      pieces = [];
      pieceBytes = 0;
      tooLong = false;
      if (wasTooLong) {
        stats.lines++;
        stats.skippedLines++;
        return null;
      }
      if (text.trim() === '') return null;
      stats.lines++;
      return text;
    };

    const buffer = Buffer.alloc(chunkBytes);
    let position = 0;
    // Stop at the size seen by stat(): a live session file keeps growing while we read it (spec §12).
    while (position < sizeLimit) {
      const want = Math.min(chunkBytes, sizeLimit - position);
      const { bytesRead } = await file.read(buffer, 0, want, position);
      if (bytesRead === 0) break; // the file shrank: stop quietly
      position += bytesRead;
      stats.bytes += bytesRead;
      const chunk = buffer.subarray(0, bytesRead);
      let start = 0;
      let nl = chunk.indexOf(NEWLINE, start);
      while (nl !== -1) {
        addPiece(chunk.subarray(start, nl));
        const line = finishLine();
        if (line !== null) yield line;
        start = nl + 1;
        nl = chunk.indexOf(NEWLINE, start);
      }
      addPiece(chunk.subarray(start));
    }
    // Last line without a trailing newline: yield it; if it was cut mid-write,
    // JSON.parse fails in the adapter and the line is counted as skipped.
    const last = finishLine();
    if (last !== null) yield last;
  } finally {
    await file.close();
  }
}
```

- [ ] **Step 4: Run the test to see it pass**

Run: `npx vitest run test/jsonl.test.ts`
Expected: PASS, `8 passed`.

- [ ] **Step 5: Lint and commit**

```bash
npm run format && npm run lint && npm run typecheck
git add src/jsonl.ts test/jsonl.test.ts
git commit -m "Feat: Add streaming JSONL splitter safe for U+2028"
```

---

### Task 3: Time helpers and active time

**Files:**
- Create: `src/time.ts`, `src/active-time.ts`
- Test: `test/time.test.ts`, `test/active-time.test.ts`

**Interfaces:**
- Consumes: `DAY_MS` from `src/constants.ts`.
- Produces:
```ts
// src/time.ts
export const WEEKDAY_NAMES: string[];                 // ['Mon',...,'Sun'], index 0 = Monday
export interface LocalParts { date: string; hour: number; weekday: number }  // date 'YYYY-MM-DD', weekday 0 = Monday
export function localParts(ms: number, tz: string): LocalParts;
export function localMidnight(date: string, tz: string): number;            // epoch ms of 00:00 local
export function addDays(date: string, n: number): string;
export function daysBetween(a: string, b: string): number;                  // b - a in days
export function weekdayOfDate(date: string): number;                        // 0 = Monday
export function isValidTimeZone(tz: string): boolean;
export function systemTimeZone(): string;
// src/active-time.ts
export interface Gap { startMs: number; ms: number }
export function activeGaps(timestamps: number[], idleMs: number): Gap[];
export function activeMs(timestamps: number[], idleMs: number): number;
```

- [ ] **Step 1: Write the failing tests**

`test/time.test.ts`:
```ts
import { describe, expect, it } from 'vitest';
import { addDays, daysBetween, isValidTimeZone, localMidnight, localParts, weekdayOfDate } from '../src/time';

describe('time helpers', () => {
  it('localParts in UTC', () => {
    expect(localParts(Date.parse('2026-10-01T10:20:00Z'), 'UTC')).toEqual({ date: '2026-10-01', hour: 10, weekday: 3 });
  });

  it('localParts crosses the date line in Pacific/Auckland (UTC+13 in October)', () => {
    expect(localParts(Date.parse('2026-10-10T12:30:00Z'), 'Pacific/Auckland')).toEqual({ date: '2026-10-11', hour: 1, weekday: 6 });
  });

  it('midnight is hour 0, never 24', () => {
    expect(localParts(Date.parse('2026-10-11T00:00:00Z'), 'UTC').hour).toBe(0);
  });

  it('localMidnight in UTC and Europe/Rome', () => {
    expect(localMidnight('2026-10-01', 'UTC')).toBe(Date.parse('2026-10-01T00:00:00Z'));
    expect(localMidnight('2026-10-01', 'Europe/Rome')).toBe(Date.parse('2026-09-30T22:00:00Z'));
  });

  it('localMidnight is correct on a DST start day (Auckland 2026-09-27, still +12 at midnight)', () => {
    expect(localMidnight('2026-09-27', 'Pacific/Auckland')).toBe(Date.parse('2026-09-26T12:00:00Z'));
    expect(localMidnight('2026-09-28', 'Pacific/Auckland')).toBe(Date.parse('2026-09-27T11:00:00Z'));
  });

  it('calendar arithmetic', () => {
    expect(addDays('2026-09-30', 1)).toBe('2026-10-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(daysBetween('2026-09-30', '2026-10-02')).toBe(2);
    expect(weekdayOfDate('2026-10-11')).toBe(6); // Sunday
    expect(weekdayOfDate('2026-10-12')).toBe(0); // Monday
  });

  it('validates time zones', () => {
    expect(isValidTimeZone('Europe/Rome')).toBe(true);
    expect(isValidTimeZone('Mars/Base')).toBe(false);
  });
});
```

`test/active-time.test.ts`:
```ts
import { describe, expect, it } from 'vitest';
import { activeGaps, activeMs } from '../src/active-time';

const MIN = 60_000;

describe('active time', () => {
  it('is zero for zero or one timestamp', () => {
    expect(activeMs([], 5 * MIN)).toBe(0);
    expect(activeMs([1000], 5 * MIN)).toBe(0);
  });

  it('sums gaps up to the idle threshold, inclusive', () => {
    expect(activeMs([0, MIN, 2 * MIN], 5 * MIN)).toBe(2 * MIN);
    expect(activeMs([0, 5 * MIN], 5 * MIN)).toBe(5 * MIN);
  });

  it('drops gaps longer than the threshold', () => {
    expect(activeMs([0, MIN, 20 * MIN, 21 * MIN], 5 * MIN)).toBe(2 * MIN);
  });

  it('sorts out-of-order timestamps first (parallel streams write out of order)', () => {
    expect(activeMs([2 * MIN, 0, MIN], 5 * MIN)).toBe(2 * MIN);
  });

  it('does not double count duplicate timestamps', () => {
    expect(activeMs([0, 0, MIN, MIN], 5 * MIN)).toBe(MIN);
  });

  it('reports where each counted gap starts', () => {
    expect(activeGaps([MIN, 0, 30 * MIN], 5 * MIN)).toEqual([{ startMs: 0, ms: MIN }]);
  });
});
```

- [ ] **Step 2: Run the tests to see them fail**

Run: `npx vitest run test/time.test.ts test/active-time.test.ts`
Expected: FAIL with `Failed to resolve import "../src/time"` and `"../src/active-time"`.

- [ ] **Step 3: Write `src/time.ts`**

```ts
/**
 * What: timezone helpers built only on Intl (no date library).
 * Why: hours, weekdays, streaks and --month must follow the user's local time
 * (spec §7 stat 8), including odd offsets (Auckland +13) and DST days.
 * Day keys are plain 'YYYY-MM-DD' strings so they sort and compare as text.
 */
import { DAY_MS } from './constants';

export const WEEKDAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export interface LocalParts { date: string; hour: number; weekday: number }
interface WallClock { year: number; month: number; day: number; hour: number; minute: number; second: number; weekday: number }

// Building an Intl.DateTimeFormat costs ~50 µs and we call this once per event,
// so we keep one formatter per timezone.
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(tz: string): Intl.DateTimeFormat {
  let f = formatters.get(tz);
  if (!f) {
    // 'en-US' + hourCycle 'h23': stable part values whatever the system locale; midnight is 00, not 24.
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', weekday: 'short',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
    formatters.set(tz, f);
  }
  return f;
}

function wallClock(ms: number, tz: string): WallClock {
  const out: WallClock = { year: 0, month: 0, day: 0, hour: 0, minute: 0, second: 0, weekday: 0 };
  for (const part of formatterFor(tz).formatToParts(new Date(ms))) {
    if (part.type === 'weekday') out.weekday = WEEKDAY_NAMES.indexOf(part.value);
    else if (part.type in out) out[part.type as keyof WallClock] = Number(part.value);
  }
  return out;
}

const pad2 = (n: number) => String(n).padStart(2, '0');
const dateKey = (y: number, m: number, d: number) => `${String(y).padStart(4, '0')}-${pad2(m)}-${pad2(d)}`;

function utcOfDate(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

export function localParts(ms: number, tz: string): LocalParts {
  const w = wallClock(ms, tz);
  return { date: dateKey(w.year, w.month, w.day), hour: w.hour, weekday: w.weekday };
}

/** Offset of tz from UTC at instant ms, in ms (e.g. +2 h for Rome in summer). */
function offsetMs(ms: number, tz: string): number {
  const w = wallClock(ms, tz);
  const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second);
  return asUtc - Math.floor(ms / 1000) * 1000;
}

/** Epoch ms of 00:00 local time on `date` in `tz`. */
export function localMidnight(date: string, tz: string): number {
  const guess = utcOfDate(date);
  // First pass uses the offset at the UTC guess; the second pass uses the offset
  // at the corrected instant, which fixes days where DST changes the offset.
  const first = guess - offsetMs(guess, tz);
  return guess - offsetMs(first, tz);
}

export function addDays(date: string, n: number): string {
  const t = new Date(utcOfDate(date) + n * DAY_MS);
  return dateKey(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

export function daysBetween(a: string, b: string): number {
  return Math.round((utcOfDate(b) - utcOfDate(a)) / DAY_MS);
}

export function weekdayOfDate(date: string): number {
  return (new Date(utcOfDate(date)).getUTCDay() + 6) % 7; // JS Sunday=0 -> our Monday=0
}

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function systemTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
}
```

- [ ] **Step 4: Write `src/active-time.ts`**

```ts
/**
 * What: gap-based active time: sum of the gaps between consecutive timestamps
 * that are no longer than the idle threshold.
 * Why: wall-clock spans are mostly idle (a 40 h session can hold 3 h of work,
 * research 01 §4). The first event of a block counts 0. Timestamps are sorted
 * first because parallel streams write lines out of order (research 01 §3.7).
 */

export interface Gap { startMs: number; ms: number }

export function activeGaps(timestamps: number[], idleMs: number): Gap[] {
  const sorted = [...timestamps].sort((a, b) => a - b);
  const gaps: Gap[] = [];
  for (let i = 1; i < sorted.length; i++) {
    const gap = sorted[i] - sorted[i - 1];
    if (gap > 0 && gap <= idleMs) gaps.push({ startMs: sorted[i - 1], ms: gap });
  }
  return gaps;
}

export function activeMs(timestamps: number[], idleMs: number): number {
  let total = 0;
  for (const g of activeGaps(timestamps, idleMs)) total += g.ms;
  return total;
}
```

- [ ] **Step 5: Run the tests to see them pass**

Run: `npx vitest run test/time.test.ts test/active-time.test.ts`
Expected: PASS, `13 passed`.

- [ ] **Step 6: Lint and commit**

```bash
npm run format && npm run lint && npm run typecheck
git add src/time.ts src/active-time.ts test/time.test.ts test/active-time.test.ts
git commit -m "Feat: Add timezone helpers and gap-based active time"
```

---

### Task 4: Official price table

**Files:**
- Create: `src/prices.ts`
- Test: `test/prices.test.ts`

**Interfaces:**
- Consumes: `ModelFamily`, `ModelPrice`, `PriceRule`, `PriceTable`, `UsageEvent` from `src/types.ts`.
- Produces:
```ts
export const PRICES: PriceTable;
export function normalizeModelId(model: string): string;
export function findPriceRule(model: string, table: PriceTable): PriceRule | null;
export function usageCostUsd(u: UsageEvent, table: PriceTable): number | null;   // null = unpriced
export function modelFamily(model: string): ModelFamily;
export function loadPriceTable(json: unknown): PriceTable;                       // throws Error on bad shape
export function mergePriceTables(base: PriceTable, override: PriceTable): PriceTable;
```

- [ ] **Step 1: Fetch the official prices (do NOT use memory)**

Use the WebFetch tool on `https://platform.claude.com/docs/en/about-claude/pricing` with the prompt: "Return ONLY the Model pricing table rows as lines 'Model | base input | 5m cache writes | 1h cache writes | cache hits | output', for every row, plus all footnotes under the table." If the tool saves the output to a file, read only that file's table section.

Compare every row with the table in Step 3 below, which was copied from that page on **2026-10-11** (snapshot used for this plan). If any number differs, or a model row was added/removed, update `PRICES.rules`, set `PRICES.date` to today's date, and update the expected values in the Step 2 test (`claude-opus-5-5` cost and the rule count). Never add a model that is not on the official page; models missing from the table stay unpriced.

Expected (as of 2026-10-11): rows for Fable 5.1, Mythos 5.1, Fable 5, Mythos 5, Opus 5.5, Opus 5, Opus 4.8, 4.7, 4.6, 4.5, 4.1, 4, Sonnet 5.5, Sonnet 5, Sonnet 4.6, 4.5, 4, Haiku 5.5 (two tiers: up to / over 100,000 prompt tokens), Haiku 4.5, Haiku 3.5.

- [ ] **Step 2: Write the failing test `test/prices.test.ts`**

```ts
import { describe, expect, it } from 'vitest';
import { PRICES, findPriceRule, loadPriceTable, mergePriceTables, modelFamily, normalizeModelId, usageCostUsd } from '../src/prices';
import type { UsageEvent } from '../src/types';

const usage = (model: string, t: Partial<UsageEvent> = {}): UsageEvent => ({
  kind: 'usage', ts: 0, session: 's', project: 'p', sidechain: false, id: 'm', model,
  input: 0, output: 0, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0, ...t,
});

describe('prices', () => {
  it('has a dated official snapshot with finite prices', () => {
    expect(PRICES.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(PRICES.source).toBe('https://platform.claude.com/docs/en/about-claude/pricing');
    expect(PRICES.rules.length).toBe(21);
    for (const r of PRICES.rules) for (const v of Object.values(r.price)) expect(Number.isFinite(v)).toBe(true);
  });

  it('normalizes Bedrock, Vertex, dated and [1m] ids', () => {
    expect(normalizeModelId('claude-haiku-4-5-20251001')).toBe('claude-haiku-4-5');
    expect(normalizeModelId('us.anthropic.claude-sonnet-4-5-20250929-v1:0')).toBe('claude-sonnet-4-5');
    expect(normalizeModelId('claude-opus-4-1@20250805')).toBe('claude-opus-4-1');
    expect(normalizeModelId('claude-opus-4-6[1m]')).toBe('claude-opus-4-6');
    expect(normalizeModelId('Claude-Opus-5-5')).toBe('claude-opus-5-5');
  });

  it('finds exact versions and does not confuse opus-5 with opus-5-5', () => {
    expect(findPriceRule('claude-opus-5-5', PRICES)?.price.out).toBe(20);
    expect(findPriceRule('claude-opus-5', PRICES)?.price.out).toBe(25);
  });

  it('returns null for unknown models (they are reported as unpriced, never guessed)', () => {
    expect(findPriceRule('claude-unknown-9', PRICES)).toBeNull();
    expect(findPriceRule('claude-opus-5-6', PRICES)).toBeNull();
    expect(findPriceRule('<synthetic>', PRICES)).toBeNull();
    expect(usageCostUsd(usage('gpt-9', { output: 1000 }), PRICES)).toBeNull();
  });

  it('computes cost per MTok for every token kind', () => {
    const u = usage('claude-opus-5-5', { input: 1e6, output: 1e6, cacheWrite5m: 1e6, cacheWrite1h: 1e6, cacheRead: 1e6 });
    expect(usageCostUsd(u, PRICES)).toBeCloseTo(4 + 20 + 5 + 8 + 0.2, 10);
  });

  it('uses the long-prompt tier for Haiku 5.5 above 100k prompt tokens', () => {
    const short = usage('claude-haiku-5-5', { input: 50_000, output: 1e6 });
    const long = usage('claude-haiku-5-5', { input: 50_000, cacheRead: 60_000, output: 1e6 });
    expect(usageCostUsd(short, PRICES)).toBeCloseTo(0.05 * 0.1 + 0.5, 10);
    expect(usageCostUsd(long, PRICES)).toBeCloseTo(0.05 * 0.5 + 0.06 * 0.05 + 2.5, 10);
  });

  it('maps models to families by substring', () => {
    expect(modelFamily('claude-opus-5-5')).toBe('opus');
    expect(modelFamily('claude-sonnet-4-5-20250929')).toBe('sonnet');
    expect(modelFamily('claude-haiku-4-5-20251001')).toBe('haiku');
    expect(modelFamily('claude-fable-5-1')).toBe('fable');
    expect(modelFamily('claude-mythos-5')).toBe('other');
    expect(modelFamily('<synthetic>')).toBe('other');
  });

  it('loads and merges a user price file (same id replaces, new id extends)', () => {
    const user = loadPriceTable({ date: '2026-12-01', rules: [
      { id: 'claude-opus-5-5', price: { in: 1, out: 2, cw5m: 3, cw1h: 4, cr: 5 } },
      { id: 'claude-unknown-9', price: { in: 1, out: 1, cw5m: 1, cw1h: 1, cr: 1 } },
    ] });
    const merged = mergePriceTables(PRICES, user);
    expect(merged.date).toBe('2026-12-01');
    expect(findPriceRule('claude-opus-5-5', merged)?.price.out).toBe(2);
    expect(findPriceRule('claude-unknown-9', merged)).not.toBeNull();
    expect(findPriceRule('claude-sonnet-5-5', merged)?.price.out).toBe(10);
  });

  it('rejects a malformed price file with a readable message', () => {
    expect(() => loadPriceTable({ rules: [] })).toThrow(/date/);
    expect(() => loadPriceTable({ date: '2026-01-01', rules: [{ id: 'x', price: { in: -1 } }] })).toThrow(/price/);
  });
});
```

- [ ] **Step 3: Run the test to see it fail**

Run: `npx vitest run test/prices.test.ts`
Expected: FAIL with `Failed to resolve import "../src/prices"`.

- [ ] **Step 4: Write `src/prices.ts`**

```ts
/**
 * What: the dated API price table and the cost of one usage event.
 * Why: the receipt shows an API-equivalent value, never a bill (spec §7 stat 4).
 * Prices differ per model version, so we match exact (normalized) model ids and
 * leave unknown models unpriced instead of guessing (plan decision D2).
 */
import type { ModelFamily, ModelPrice, PriceRule, PriceTable, UsageEvent } from './types';

// Column order matches the official table: base input, 5m cache write, 1h cache write, cache hit, output.
const p = (input: number, cw5m: number, cw1h: number, cr: number, out: number): ModelPrice => ({ in: input, out, cw5m, cw1h, cr });

// Source: https://platform.claude.com/docs/en/about-claude/pricing (fetched 2026-10-11).
// USD per million tokens. Fast-mode/data-residency multipliers are ignored (approximate by design).
export const PRICES: PriceTable = {
  date: '2026-10-11',
  source: 'https://platform.claude.com/docs/en/about-claude/pricing',
  rules: [
    { id: 'claude-fable-5-1', price: p(10, 12.5, 20, 0.25, 50) },
    { id: 'claude-mythos-5-1', price: p(10, 12.5, 20, 0.25, 50) },
    { id: 'claude-fable-5', price: p(10, 12.5, 20, 1, 50) },
    { id: 'claude-mythos-5', price: p(10, 12.5, 20, 1, 50) },
    { id: 'claude-opus-5-5', price: p(4, 5, 8, 0.2, 20) },
    { id: 'claude-opus-5', price: p(5, 6.25, 10, 0.5, 25) },
    { id: 'claude-opus-4-8', price: p(5, 6.25, 10, 0.5, 25) },
    { id: 'claude-opus-4-7', price: p(5, 6.25, 10, 0.5, 25) },
    { id: 'claude-opus-4-6', price: p(5, 6.25, 10, 0.5, 25) },
    { id: 'claude-opus-4-5', price: p(5, 6.25, 10, 0.5, 25) },
    { id: 'claude-opus-4-1', price: p(15, 18.75, 30, 1.5, 75) },
    { id: 'claude-opus-4', price: p(15, 18.75, 30, 1.5, 75) },
    { id: 'claude-sonnet-5-5', price: p(2, 2.5, 4, 0.1, 10) },
    { id: 'claude-sonnet-5', price: p(2, 2.5, 4, 0.2, 10) },
    { id: 'claude-sonnet-4-6', price: p(3, 3.75, 6, 0.3, 15) },
    { id: 'claude-sonnet-4-5', price: p(3, 3.75, 6, 0.3, 15) },
    { id: 'claude-sonnet-4', price: p(3, 3.75, 6, 0.3, 15) },
    {
      id: 'claude-haiku-5-5',
      price: p(0.1, 0.125, 0.2, 0.01, 0.5),
      // Official table: separate row "for prompts over 100,000 tokens".
      longPrompt: { overTokens: 100_000, price: p(0.5, 0.625, 1, 0.05, 2.5) },
    },
    { id: 'claude-haiku-4-5', price: p(1, 1.25, 2, 0.1, 5) },
    // Old naming scheme (claude-3-5-haiku-YYYYMMDD) for Haiku 3.5.
    { id: 'claude-3-5-haiku', price: p(0.8, 1, 1.6, 0.08, 4) },
    { id: 'claude-haiku-3-5', price: p(0.8, 1, 1.6, 0.08, 4) },
  ],
};

/** Strip decorations so 'us.anthropic.claude-x-20250101-v1:0' and 'claude-x[1m]' become 'claude-x'. */
export function normalizeModelId(model: string): string {
  let id = model.toLowerCase().trim();
  id = id.replace(/\[.*\]$/, ''); // context-window tag, e.g. [1m]
  id = id.replace(/^.*anthropic\./, ''); // Bedrock region/vendor prefix
  id = id.replace(/-v\d+(:\d+)?$/, ''); // Bedrock version suffix
  id = id.replace(/@.*$/, ''); // Vertex snapshot suffix
  id = id.replace(/-\d{8}$/, ''); // dated snapshot, e.g. -20251001
  return id;
}

export function findPriceRule(model: string, table: PriceTable): PriceRule | null {
  const id = normalizeModelId(model);
  return table.rules.find((r) => r.id === id) ?? null;
}

export function usageCostUsd(u: UsageEvent, table: PriceTable): number | null {
  const rule = findPriceRule(u.model, table);
  if (!rule) return null;
  const promptTokens = u.input + u.cacheWrite5m + u.cacheWrite1h + u.cacheRead;
  const price = rule.longPrompt && promptTokens > rule.longPrompt.overTokens ? rule.longPrompt.price : rule.price;
  return (
    (u.input * price.in + u.output * price.out + u.cacheWrite5m * price.cw5m + u.cacheWrite1h * price.cw1h + u.cacheRead * price.cr) /
    1_000_000
  );
}

/** Families are only for the model-mix line, so a substring match is enough. */
export function modelFamily(model: string): ModelFamily {
  const m = model.toLowerCase();
  if (m.includes('opus')) return 'opus';
  if (m.includes('sonnet')) return 'sonnet';
  if (m.includes('haiku')) return 'haiku';
  if (m.includes('fable')) return 'fable';
  return 'other';
}

function readPrice(v: unknown, where: string): ModelPrice {
  const o = (typeof v === 'object' && v !== null ? v : {}) as Record<string, unknown>;
  const out = {} as ModelPrice;
  for (const k of ['in', 'out', 'cw5m', 'cw1h', 'cr'] as const) {
    const n = o[k];
    if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) {
      throw new Error(`${where}: price.${k} must be a number >= 0 (USD per million tokens)`);
    }
    out[k] = n;
  }
  return out;
}

/** Validate a --prices JSON file (same shape as PRICES; source optional). */
export function loadPriceTable(json: unknown): PriceTable {
  const o = (typeof json === 'object' && json !== null ? json : {}) as Record<string, unknown>;
  if (typeof o.date !== 'string' || o.date === '') throw new Error('missing "date" (e.g. "2026-12-01")');
  if (!Array.isArray(o.rules)) throw new Error('missing "rules" array');
  const rules: PriceRule[] = o.rules.map((r: unknown, i: number) => {
    const rule = (typeof r === 'object' && r !== null ? r : {}) as Record<string, unknown>;
    if (typeof rule.id !== 'string' || rule.id === '') throw new Error(`rules[${i}]: missing "id"`);
    return { id: normalizeModelId(rule.id), price: readPrice(rule.price, `rules[${i}]`) };
  });
  return { date: o.date, source: typeof o.source === 'string' ? o.source : 'user file', rules };
}

export function mergePriceTables(base: PriceTable, override: PriceTable): PriceTable {
  const overridden = new Set(override.rules.map((r) => r.id));
  return {
    date: override.date,
    source: override.source,
    rules: [...override.rules, ...base.rules.filter((r) => !overridden.has(r.id))],
  };
}
```

- [ ] **Step 5: Run the test to see it pass**

Run: `npx vitest run test/prices.test.ts`
Expected: PASS, `9 passed`.

- [ ] **Step 6: Lint and commit**

```bash
npm run format && npm run lint && npm run typecheck
git add src/prices.ts test/prices.test.ts
git commit -m "Feat: Add dated official price table with unpriced fallback"
```

---

### Task 5: Vocabulary and habit counters

**Files:**
- Create: `src/vocab.ts`
- Test: `test/vocab.test.ts`

**Interfaces:**
- Consumes: `Counters` from `src/types.ts`.
- Produces:
```ts
export const CONTINUE_PROMPTS: Set<string>;
export const YES_PROMPTS: Set<string>;
export const HARNESS_PREFIXES: string[];
export const INTERRUPT_PREFIX: string;           // '[Request interrupted'
export const CODE_EXTENSIONS: Set<string>;
export function normalizePrompt(text: string): string;
export function countPromptHabits(text: string): Counters;      // continue, yes, please, thanks
export function countAssistantPhrases(text: string): Counters;  // absolutelyRight
export function countWords(text: string): number;
export function startsWithHarnessMarkup(text: string): boolean;
export function isCodeExt(ext: string): boolean;
```

- [ ] **Step 1: Write the failing test `test/vocab.test.ts`**

```ts
import { describe, expect, it } from 'vitest';
import { countAssistantPhrases, countPromptHabits, countWords, isCodeExt, normalizePrompt, startsWithHarnessMarkup } from '../src/vocab';

describe('vocab', () => {
  it('normalizes case, spaces and trailing punctuation', () => {
    expect(normalizePrompt('  Continue!!  ')).toBe('continue');
    expect(normalizePrompt('Go   ahead.')).toBe('go ahead');
  });

  it('counts whole-prompt continue/yes only when the whole prompt matches', () => {
    expect(countPromptHabits('continue')).toEqual({ continue: 1 });
    expect(countPromptHabits('Keep going.')).toEqual({ continue: 1 });
    expect(countPromptHabits('LGTM')).toEqual({ yes: 1 });
    expect(countPromptHabits('yes but change the test')).toEqual({});
  });

  it('counts please and thanks as whole words, every occurrence', () => {
    expect(countPromptHabits('please fix it, thanks. Thank you!')).toEqual({ please: 1, thanks: 2 });
    expect(countPromptHabits('pleased to see thanksgiving')).toEqual({});
  });

  it("counts you're absolutely right with straight and curly apostrophes", () => {
    expect(countAssistantPhrases("You're absolutely right! you’re absolutely right.")).toEqual({ absolutelyRight: 2 });
    expect(countAssistantPhrases('You are right')).toEqual({});
  });

  it('counts words', () => {
    expect(countWords('')).toBe(0);
    expect(countWords('  fix   the bug ')).toBe(3);
  });

  it('detects harness markup', () => {
    expect(startsWithHarnessMarkup('<command-name>/clear</command-name>')).toBe(true);
    expect(startsWithHarnessMarkup('<local-command-stdout>x')).toBe(true);
    expect(startsWithHarnessMarkup('fix <command-name> parsing')).toBe(false);
  });

  it('knows code extensions and excludes docs/config', () => {
    expect(isCodeExt('ts')).toBe(true);
    expect(isCodeExt('md')).toBe(false);
    expect(isCodeExt('json')).toBe(false);
  });
});
```

- [ ] **Step 2: Run the test to see it fail**

Run: `npx vitest run test/vocab.test.ts`
Expected: FAIL with `Failed to resolve import "../src/vocab"`.

- [ ] **Step 3: Write `src/vocab.ts`**

```ts
/**
 * What: the fixed word lists behind the habit counters and the code-file list.
 * Why: we only ever count words from these lists, never arbitrary phrases
 * (spec §7 stat 11). Keeping them in one small file lets any user inspect
 * exactly what is counted.
 */
import type { Counters } from './types';

/** Whole-prompt matches after normalizePrompt(). */
export const CONTINUE_PROMPTS = new Set(['continue', 'go on', 'keep going', 'proceed', 'next']);
export const YES_PROMPTS = new Set(['yes', 'y', 'ok', 'okay', 'sure', 'do it', 'go ahead', 'lgtm']);

/** User lines starting with these are written by Claude Code itself, not typed (research 01 §3.5). */
export const INTERRUPT_PREFIX = '[Request interrupted';
export const HARNESS_PREFIXES = ['<task-notification>', '<local-command-', '<command-name>', '<bash-input>', INTERRUPT_PREFIX];

/** Extensions that count as "languages". Docs and config (.md, .json, .yml) are left out on purpose. */
export const CODE_EXTENSIONS = new Set([
  'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'py', 'java', 'kt', 'go', 'rs', 'c', 'h', 'cpp', 'cc', 'hpp',
  'cs', 'rb', 'php', 'swift', 'scala', 'sh', 'bash', 'zsh', 'ps1', 'sql', 'html', 'css', 'scss', 'vue',
  'svelte', 'dart', 'lua', 'r', 'ino', 'zig', 'ex', 'exs', 'hs', 'clj', 'pl',
]);

const PLEASE = /\bplease\b/gi;
const THANKS = /\bthanks\b|\bthank you\b/gi;
const ABSOLUTELY_RIGHT = /you['’]re absolutely right/gi;

export function normalizePrompt(text: string): string {
  return text.toLowerCase().replace(/\s+/g, ' ').trim().replace(/[.!?,;:]+$/, '').trim();
}

export function countPromptHabits(text: string): Counters {
  const out: Counters = {};
  const norm = normalizePrompt(text);
  if (CONTINUE_PROMPTS.has(norm)) out.continue = 1;
  if (YES_PROMPTS.has(norm)) out.yes = 1;
  const please = text.match(PLEASE)?.length ?? 0;
  if (please > 0) out.please = please;
  const thanks = text.match(THANKS)?.length ?? 0;
  if (thanks > 0) out.thanks = thanks;
  return out;
}

export function countAssistantPhrases(text: string): Counters {
  const n = text.match(ABSOLUTELY_RIGHT)?.length ?? 0;
  return n > 0 ? { absolutelyRight: n } : {};
}

export function countWords(text: string): number {
  const t = text.trim();
  return t === '' ? 0 : t.split(/\s+/).length;
}

export function startsWithHarnessMarkup(text: string): boolean {
  const t = text.trimStart();
  return HARNESS_PREFIXES.some((prefix) => t.startsWith(prefix));
}

export function isCodeExt(ext: string): boolean {
  return CODE_EXTENSIONS.has(ext);
}
```

- [ ] **Step 4: Run the test to see it pass**

Run: `npx vitest run test/vocab.test.ts`
Expected: PASS, `7 passed`.

- [ ] **Step 5: Lint and commit**

```bash
npm run format && npm run lint && npm run typecheck
git add src/vocab.ts test/vocab.test.ts
git commit -m "Feat: Add fixed vocabulary for habit counters"
```

---

### Task 6: Formatting helpers and persona

**Files:**
- Create: `src/format.ts`, `src/persona.ts`
- Test: `test/format.test.ts`, `test/persona.test.ts`

**Interfaces:**
- Consumes: nothing beyond `src/types.ts` style conventions.
- Produces:
```ts
// src/format.ts
export function formatDuration(ms: number): string;   // '0m', '<1m', '45m', '1h 05m', '70h 36m'
export function formatCount(n: number): string;      // '543', '9.4k', '11.7M', '2.97B'
export function formatUsd(n: number): string;        // '$1,552.00'
export function formatPct(x: number): string;        // 0.614 -> '61%'
export function formatRatio(x: number): string;      // 7.76 -> '7.8x'
export function truncate(s: string, max: number): string;  // 'abcdef',4 -> 'abc…'
// src/persona.ts
export interface PersonaInput {
  activeMs: number; nightMs: number; weekendMs: number; subagentShare: number;
  agentCalls: number; prompts: number; longestSessionMs: number; medianSessionMs: number; sessions: number;
}
export function pickPersona(p: PersonaInput): { title: string; reason: string };
```

- [ ] **Step 1: Write the failing tests**

`test/format.test.ts`:
```ts
import { describe, expect, it } from 'vitest';
import { formatCount, formatDuration, formatPct, formatRatio, formatUsd, truncate } from '../src/format';

const MIN = 60_000;

describe('format', () => {
  it('formats durations', () => {
    expect(formatDuration(0)).toBe('0m');
    expect(formatDuration(20_000)).toBe('<1m');
    expect(formatDuration(45 * MIN)).toBe('45m');
    expect(formatDuration(65 * MIN)).toBe('1h 05m');
    expect(formatDuration((70 * 60 + 36) * MIN)).toBe('70h 36m');
    expect(formatDuration(Number.NaN)).toBe('0m');
  });

  it('formats counts with 3 significant digits', () => {
    expect(formatCount(0)).toBe('0');
    expect(formatCount(543)).toBe('543');
    expect(formatCount(1000)).toBe('1k');
    expect(formatCount(9_400)).toBe('9.4k');
    expect(formatCount(21_200)).toBe('21.2k');
    expect(formatCount(158_000)).toBe('158k');
    expect(formatCount(999_999)).toBe('1M');
    expect(formatCount(11_700_000)).toBe('11.7M');
    expect(formatCount(2_970_000_000)).toBe('2.97B');
    expect(formatCount(Number.POSITIVE_INFINITY)).toBe('0');
  });

  it('formatCount and formatUsd ignore the system locale', () => {
    expect(formatCount(1_234_567)).toBe('1.23M');
    expect(formatUsd(1552)).toBe('$1,552.00');
    expect(formatUsd(0)).toBe('$0.00');
    expect(formatUsd(0.04608)).toBe('$0.05');
  });

  it('formats percentages and ratios', () => {
    expect(formatPct(0.614)).toBe('61%');
    expect(formatPct(Number.NaN)).toBe('0%');
    expect(formatRatio(7.76)).toBe('7.8x');
  });

  it('truncates with an ellipsis', () => {
    expect(truncate('abcdef', 4)).toBe('abc…');
    expect(truncate('ab', 4)).toBe('ab');
    expect(truncate('abc', 1)).toBe('…');
    expect(truncate('abc', 0)).toBe('');
  });
});
```

`test/persona.test.ts`:
```ts
import { describe, expect, it } from 'vitest';
import { type PersonaInput, pickPersona } from '../src/persona';

const H = 3_600_000;
const base: PersonaInput = {
  activeMs: 40 * H, nightMs: 0, weekendMs: 0, subagentShare: 0, agentCalls: 0,
  prompts: 500, longestSessionMs: H, medianSessionMs: 30 * 60_000, sessions: 50,
};

describe('persona', () => {
  it('Night Owl at >= 25% of active time after midnight', () => {
    const p = pickPersona({ ...base, nightMs: 10 * H });
    expect(p.title).toBe('Night Owl');
    expect(p.reason).toBe('25% of your active time was between midnight and 5am');
  });

  it('Conductor by subagent share or by Agent calls per prompt', () => {
    expect(pickPersona({ ...base, subagentShare: 0.4 }).title).toBe('Conductor');
    expect(pickPersona({ ...base, agentCalls: 100 }).title).toBe('Conductor');
    expect(pickPersona({ ...base, agentCalls: 99 }).title).not.toBe('Conductor');
  });

  it('Marathoner with a 4h session', () => {
    expect(pickPersona({ ...base, longestSessionMs: 4 * H }).title).toBe('Marathoner');
  });

  it('Weekend Warrior at >= 40% on weekends', () => {
    expect(pickPersona({ ...base, weekendMs: 16 * H }).title).toBe('Weekend Warrior');
  });

  it('Sprinter: short median and many sessions', () => {
    expect(pickPersona({ ...base, medianSessionMs: 9 * 60_000, sessions: 30 }).title).toBe('Sprinter');
    expect(pickPersona({ ...base, medianSessionMs: 9 * 60_000, sessions: 29 }).title).toBe('Steady Hand');
  });

  it('rules fire in order: Night Owl beats Conductor', () => {
    expect(pickPersona({ ...base, nightMs: 20 * H, subagentShare: 0.9 }).title).toBe('Night Owl');
  });

  it('defaults to Steady Hand, also with zero activity', () => {
    expect(pickPersona(base).title).toBe('Steady Hand');
    const zero = pickPersona({ ...base, activeMs: 0, prompts: 0, sessions: 0, longestSessionMs: 0, medianSessionMs: 0 });
    expect(zero.title).toBe('Steady Hand');
    expect(zero.reason).not.toContain('NaN');
  });
});
```

- [ ] **Step 2: Run the tests to see them fail**

Run: `npx vitest run test/format.test.ts test/persona.test.ts`
Expected: FAIL with `Failed to resolve import "../src/format"` and `"../src/persona"`.

- [ ] **Step 3: Write `src/format.ts`**

```ts
/**
 * What: number, money, duration and width formatting shared by receipt, terminal and persona.
 * Why: "11.7M" and "70h 36m" must look the same everywhere, and the image must
 * not change with the system locale, so everything is fixed to en-US.
 */

const SCALES: [number, string][] = [
  [1e9, 'B'],
  [1e6, 'M'],
  [1e3, 'k'],
];
const USD = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0m';
  const totalMin = Math.round(ms / 60_000);
  if (totalMin < 1) return '<1m';
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return h === 0 ? `${m}m` : `${h}h ${String(m).padStart(2, '0')}m`;
}

export function formatCount(n: number): string {
  if (!Number.isFinite(n)) return '0';
  const abs = Math.abs(n);
  if (abs < 1000) return String(Math.round(n));
  let i = SCALES.findIndex(([scale]) => abs >= scale);
  let v = Number((n / SCALES[i][0]).toPrecision(3));
  // 999_999 would round to "1000k": move up one unit instead.
  if (Math.abs(v) >= 1000 && i > 0) {
    i -= 1;
    v = Number((n / SCALES[i][0]).toPrecision(3));
  }
  return `${v}${SCALES[i][1]}`;
}

export function formatUsd(n: number): string {
  return USD.format(Number.isFinite(n) ? n : 0);
}

export function formatPct(x: number): string {
  return `${Math.round((Number.isFinite(x) ? x : 0) * 100)}%`;
}

export function formatRatio(x: number): string {
  return `${(Number.isFinite(x) ? x : 0).toFixed(1)}x`;
}

/** Cut to `max` characters, marking the cut with an ellipsis (U+2026 is in the bundled Latin fonts). */
export function truncate(s: string, max: number): string {
  if (max <= 0) return '';
  if (s.length <= max) return s;
  return `${s.slice(0, max - 1)}…`;
}
```

- [ ] **Step 4: Write `src/persona.ts`**

```ts
/**
 * What: picks the receipt's "CASHIER" title from a few fixed rules, first match wins.
 * Why: a title people are happy to share (spec §7.2), computed from numbers only.
 * Thresholds are chosen by eye (spec open question 6) and kept here, commented,
 * so they are easy to tune.
 */
import { formatDuration, formatPct } from './format';

const HOUR = 3_600_000;
const NIGHT_SHARE = 0.25; // rule 1: >= 25% of active time between 00:00 and 04:59
const CONDUCTOR_SHARE = 0.4; // rule 2: >= 40% of output tokens written by subagents...
const PROMPTS_PER_AGENT_CALL = 5; // ...or >= 1 Agent call every 5 prompts
const MARATHON_MS = 4 * HOUR; // rule 3: longest session >= 4 h of active time
const WEEKEND_SHARE = 0.4; // rule 4: >= 40% of active time on Saturday/Sunday
const SPRINT_MEDIAN_MS = 10 * 60_000; // rule 5: median session < 10 min...
const SPRINT_MIN_SESSIONS = 30; // ...and at least 30 sessions

export interface PersonaInput {
  activeMs: number; nightMs: number; weekendMs: number; subagentShare: number;
  agentCalls: number; prompts: number; longestSessionMs: number; medianSessionMs: number; sessions: number;
}

export function pickPersona(p: PersonaInput): { title: string; reason: string } {
  const share = (ms: number) => (p.activeMs > 0 ? ms / p.activeMs : 0);
  if (share(p.nightMs) >= NIGHT_SHARE) {
    return { title: 'Night Owl', reason: `${formatPct(share(p.nightMs))} of your active time was between midnight and 5am` };
  }
  if (p.subagentShare >= CONDUCTOR_SHARE) {
    return { title: 'Conductor', reason: `${formatPct(p.subagentShare)} of the tokens were written by subagents` };
  }
  if (p.agentCalls > 0 && p.agentCalls * PROMPTS_PER_AGENT_CALL >= p.prompts) {
    return { title: 'Conductor', reason: `${p.agentCalls} subagent calls for ${p.prompts} prompts` };
  }
  if (p.longestSessionMs >= MARATHON_MS) {
    return { title: 'Marathoner', reason: `Your longest session had ${formatDuration(p.longestSessionMs)} of active time` };
  }
  if (share(p.weekendMs) >= WEEKEND_SHARE) {
    return { title: 'Weekend Warrior', reason: `${formatPct(share(p.weekendMs))} of your active time was on weekends` };
  }
  if (p.medianSessionMs < SPRINT_MEDIAN_MS && p.sessions >= SPRINT_MIN_SESSIONS) {
    return { title: 'Sprinter', reason: `${p.sessions} sessions, ${formatDuration(p.medianSessionMs)} each (median)` };
  }
  return { title: 'Steady Hand', reason: 'No extremes: a steady month with the agent' };
}
```

- [ ] **Step 5: Run the tests to see them pass**

Run: `npx vitest run test/format.test.ts test/persona.test.ts`
Expected: PASS (all tests in both files green, 0 failed).

- [ ] **Step 6: Lint and commit**

```bash
npm run format && npm run lint && npm run typecheck
git add src/format.ts src/persona.ts test/format.test.ts test/persona.test.ts
git commit -m "Feat: Add formatting helpers and persona rules"
```

---

### Task 7: Synthetic fixture generator

**Files:**
- Create: `test/helpers/fixture.ts`
- Test: `test/fixture.test.ts`

**Interfaces:**
- Consumes: nothing from `src/` (it writes JSONL shaped like real Claude Code transcripts, research 01 §2-§3).
- Produces (used by Tasks 8, 9, 16, 17):
```ts
export const T0: number;  export const T2: number;  export const OLD: number;
export const PERIOD: { sinceMs: number; untilMs: number };    // 2026-09-11T00:00Z .. 2026-10-11T00:00Z
export const PROJECT_MAIN: string; export const PROJECT_SIDE: string; export const PROJECT_OLD: string;
export const TRUNCATED_TAIL: string;
export type Json = Record<string, unknown>;
export function userPrompt(session: string, ts: number, content: string | Json[], extra?: Json): Json;
export function toolResult(session: string, ts: number, toolUseId: string, isError: boolean, sidechain?: boolean): Json;
export interface UsageSpec { input: number; output: number; cw5m?: number; cw1h?: number; cr?: number }
export function assistantLines(o: { session: string; startTs: number; msgId: string; model: string; usage: UsageSpec; blocks: Json[]; sidechain?: boolean }): Json[];
export function text(t: string): Json;  export function thinking(): Json;
export function toolUse(id: string, name: string, input: Json): Json;
export function syntheticError(session: string, ts: number, status: number): Json;
export function systemLine(session: string, ts: number): Json;
export function toJsonl(lines: (Json | string)[], tail?: string): string;
export interface FixtureFiles { root: string; projectsDir: string; mainFile: string; subagentFile: string; sideFile: string; oldFile: string; emptyFile: string }
export function writeFixtureTree(root: string): FixtureFiles;
export const FIXTURE_EXPECTED: { /* hand-computed totals, see Step 3 */ };
```

- [ ] **Step 1: Write the failing test `test/fixture.test.ts`**

```ts
import { existsSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PERIOD, TRUNCATED_TAIL, writeFixtureTree } from './helpers/fixture';

describe('fixture generator', () => {
  it('writes a fake ~/.claude with every tricky case', () => {
    const root = mkdtempSync(join(tmpdir(), 'br-fx-'));
    const fx = writeFixtureTree(root);
    const main = readFileSync(fx.mainFile);
    // raw U+2028 bytes (E2 80 A8) inside a JSON string, not escaped
    expect(main.includes(Buffer.from([0xe2, 0x80, 0xa8]))).toBe(true);
    // the live file ends mid-line, without a newline
    expect(main.toString('utf8').endsWith(TRUNCATED_TAIL)).toBe(true);
    expect(main.toString('utf8')).toContain('{not json');
    expect(readFileSync(fx.subagentFile, 'utf8')).toContain('"isSidechain":true');
    expect(statSync(fx.emptyFile).size).toBe(0);
    expect(statSync(fx.oldFile).mtimeMs).toBeLessThan(PERIOD.sinceMs);
    // files the tool must never open
    expect(existsSync(join(root, 'history.jsonl'))).toBe(true);
    expect(existsSync(join(root, '.credentials.json'))).toBe(true);
  });
});
```

- [ ] **Step 2: Run the test to see it fail**

Run: `npx vitest run test/fixture.test.ts`
Expected: FAIL with `Failed to resolve import "./helpers/fixture"`.

- [ ] **Step 3: Write `test/helpers/fixture.ts`**

```ts
/**
 * What: builds a fake ~/.claude folder whose JSONL lines are shaped like real
 * Claude Code transcripts, plus the totals computed by hand for it.
 * Why: tests must never use real transcripts (private). Every pitfall from
 * docs/research/01-transcript-format.md §3 is reproduced here on purpose.
 */
import { mkdirSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export type Json = Record<string, unknown>;

export const T0 = Date.parse('2026-10-01T10:00:00.000Z'); // Thursday
export const T2 = Date.parse('2026-10-02T23:30:00.000Z'); // Friday in UTC, 01:30 Saturday in Europe/Rome
export const OLD = Date.parse('2026-08-01T10:00:00.000Z'); // before PERIOD
export const PERIOD = { sinceMs: Date.parse('2026-09-11T00:00:00.000Z'), untilMs: Date.parse('2026-10-11T00:00:00.000Z') };
// Folder names are the encoded cwd (every non-alphanumeric char -> '-'), research 01 §1.
export const PROJECT_MAIN = '-home-user-secret-client-acme';
export const PROJECT_SIDE = '-home-user-side-project';
export const PROJECT_OLD = '-home-user-old-project';
// What a live session file looks like while Claude Code is still writing the last line.
export const TRUNCATED_TAIL = '{"type":"user","timestamp":"2026-10-0';

const iso = (ms: number) => new Date(ms).toISOString();
const sec = (n: number) => n * 1000;

function base(session: string, ts: number, sidechain = false): Json {
  return {
    uuid: `u-${ts}`, parentUuid: null, isSidechain: sidechain, timestamp: iso(ts), sessionId: session,
    // private fields that must never reach the output
    cwd: '/home/user/secret-client-acme', gitBranch: 'feature/secret', version: '2.1.296', userType: 'external',
  };
}

export function userPrompt(session: string, ts: number, content: string | Json[], extra: Json = {}): Json {
  return { ...base(session, ts), type: 'user', message: { role: 'user', content }, ...extra };
}

export function toolResult(session: string, ts: number, toolUseId: string, isError: boolean, sidechain = false): Json {
  return {
    ...base(session, ts, sidechain), type: 'user',
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: toolUseId, content: isError ? 'Exit code 1\nsecret output' : 'ok', is_error: isError }] },
    toolUseResult: { stdout: 'secret stdout', stderr: '' },
  };
}

export interface UsageSpec { input: number; output: number; cw5m?: number; cw1h?: number; cr?: number }

/**
 * Claude Code writes one line per content block of a message; early lines carry a
 * partial output_tokens, the last line the final value (research 01 §3.1).
 */
export function assistantLines(o: {
  session: string; startTs: number; msgId: string; model: string; usage: UsageSpec; blocks: Json[]; sidechain?: boolean;
}): Json[] {
  const cw5m = o.usage.cw5m ?? 0;
  const cw1h = o.usage.cw1h ?? 0;
  return o.blocks.map((block, i) => ({
    ...base(o.session, o.startTs + sec(i), o.sidechain ?? false),
    type: 'assistant',
    requestId: `req-${o.msgId}`,
    message: {
      id: o.msgId, model: o.model, role: 'assistant', content: [block],
      usage: {
        input_tokens: o.usage.input,
        output_tokens: Math.round((o.usage.output * (i + 1)) / o.blocks.length),
        cache_creation_input_tokens: cw5m + cw1h,
        cache_read_input_tokens: o.usage.cr ?? 0,
        cache_creation: { ephemeral_5m_input_tokens: cw5m, ephemeral_1h_input_tokens: cw1h },
      },
    },
  }));
}

export const text = (t: string): Json => ({ type: 'text', text: t });
export const thinking = (): Json => ({ type: 'thinking', thinking: 'secret reasoning' });
export const toolUse = (id: string, name: string, input: Json): Json => ({ type: 'tool_use', id, name, input });

export function syntheticError(session: string, ts: number, status: number): Json {
  return {
    ...base(session, ts), type: 'assistant', isApiErrorMessage: true, apiErrorStatus: status,
    error: status === 429 ? 'rate_limit' : 'server_error',
    message: { id: `syn-${ts}`, model: '<synthetic>', role: 'assistant', content: [text('API Error')], usage: { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } },
  };
}

export function systemLine(session: string, ts: number): Json {
  return { ...base(session, ts), type: 'system', subtype: 'turn_duration', durationMs: 1234 };
}

/** Objects are JSON-encoded (JSON.stringify keeps U+2028 raw); strings are written as-is. */
export function toJsonl(lines: (Json | string)[], tail = ''): string {
  return `${lines.map((l) => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n')}\n${tail}`;
}

function mainSessionLines(): (Json | string)[] {
  const S = 's1';
  const m1 = assistantLines({
    session: S, startTs: T0 + sec(30), msgId: 'm1', model: 'claude-opus-5-5',
    usage: { input: 100, output: 400, cw5m: 1000, cr: 50_000 },
    blocks: [
      thinking(),
      text("You're absolutely right, let me look."),
      toolUse('tu1', 'Edit', { file_path: 'C:\\work\\acme\\src\\app.ts', old_string: 'a\nb', new_string: 'a\nb\nc\nd' }),
      toolUse('tu2', 'Bash', { command: 'cat .env', description: 'secret' }),
    ],
  });
  return [
    userPrompt(S, T0, 'please fix the login bug, thanks'),
    ...m1,
    m1[m1.length - 1], // the same line again, as after a resume
    toolResult(S, T0 + sec(40), 'tu1', false),
    toolResult(S, T0 + sec(41), 'tu2', true),
    userPrompt(S, T0 + sec(60), 'continue'),
    ...assistantLines({
      session: S, startTs: T0 + sec(90), msgId: 'm2', model: 'claude-sonnet-5-5',
      usage: { input: 10, output: 100, cr: 1000 },
      blocks: [
        text('Done.'),
        toolUse('tu3', 'Task', { description: 'secret task', prompt: 'secret prompt', subagent_type: 'general-purpose' }),
        toolUse('tu4', 'mcp__github__create_issue', { title: 'secret' }),
        toolUse('tu5', 'Write', { file_path: '/home/user/secret-client-acme/README.md', content: 'l1\nl2\nl3' }),
      ],
    }),
    userPrompt(S, T0 + sec(1200), '[Request interrupted by user]'),
    userPrompt(S, T0 + sec(1210), 'Caveat: harness text', { isMeta: true }),
    userPrompt(S, T0 + sec(1220), '<command-name>/clear</command-name>'),
    userPrompt(S, T0 + sec(1230), 'Agent finished', { origin: { kind: 'task-notification' } }),
    syntheticError(S, T0 + sec(1260), 429),
    systemLine(S, T0 + sec(1265)),
    { ...base(S, T0 + sec(1266)), type: 'assistant' }, // assistant line without message: must not crash
    { type: 'file-history-snapshot', messageId: 'x' }, // no timestamp: ignored
    ...assistantLines({
      session: S, startTs: T0 + sec(1320), msgId: 'm3', model: 'claude-unknown-9',
      usage: { input: 5, output: 50 },
      blocks: [text('line one\u2028line two')],
    }),
    '{not json',
  ];
}

function subagentLines(): Json[] {
  const S = 's1';
  return [
    { ...userPrompt(S, T0 + sec(95), 'secret subagent prompt'), isSidechain: true, agentId: 'a1' },
    ...assistantLines({
      session: S, startTs: T0 + sec(100), msgId: 'm4', model: 'claude-haiku-4-5-20251001',
      usage: { input: 20, output: 300 }, blocks: [toolUse('tu6', 'Read', { file_path: '/home/user/secret-client-acme/src/db.py' })], sidechain: true,
    }),
    toolResult(S, T0 + sec(105), 'tu6', false, true),
  ];
}

function sideSessionLines(): Json[] {
  const S = 's2';
  return [
    userPrompt(S, T2, 'yes'),
    ...assistantLines({ session: S, startTs: T2 + sec(30), msgId: 'm5', model: 'claude-opus-5-5', usage: { input: 10, output: 1000 }, blocks: [text('Sure.')] }),
    userPrompt(S, T2 + sec(120), [{ type: 'text', text: 'thank you' }]),
  ];
}

function oldSessionLines(): Json[] {
  return [
    userPrompt('s3', OLD, 'continue'),
    ...assistantLines({ session: 's3', startTs: OLD + sec(10), msgId: 'm6', model: 'claude-opus-5-5', usage: { input: 1, output: 999 }, blocks: [text('ok')] }),
  ];
}

export interface FixtureFiles {
  root: string; projectsDir: string; mainFile: string; subagentFile: string; sideFile: string; oldFile: string; emptyFile: string;
}

function write(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

export function writeFixtureTree(root: string): FixtureFiles {
  const projectsDir = join(root, 'projects');
  const files: FixtureFiles = {
    root, projectsDir,
    mainFile: join(projectsDir, PROJECT_MAIN, 's1.jsonl'),
    subagentFile: join(projectsDir, PROJECT_MAIN, 's1', 'subagents', 'agent-a1.jsonl'),
    sideFile: join(projectsDir, PROJECT_SIDE, 's2.jsonl'),
    oldFile: join(projectsDir, PROJECT_OLD, 's3.jsonl'),
    emptyFile: join(projectsDir, PROJECT_SIDE, 'empty.jsonl'),
  };
  write(files.mainFile, toJsonl(mainSessionLines(), TRUNCATED_TAIL));
  write(files.subagentFile, toJsonl(subagentLines()));
  write(files.sideFile, toJsonl(sideSessionLines()));
  write(files.oldFile, toJsonl(oldSessionLines()));
  write(files.emptyFile, '');
  // Files the tool must never open (spec §10 allowlist): outside projects/ or not .jsonl.
  write(join(root, 'history.jsonl'), `${JSON.stringify({ display: 'secret typed prompt', timestamp: T0 })}\n`);
  write(join(root, '.credentials.json'), '{"token":"secret"}');
  write(join(projectsDir, PROJECT_MAIN, 'memory', 'MEMORY.md'), '# secret notes\n');
  write(join(projectsDir, PROJECT_MAIN, 'tool-results', 'x.txt'), 'secret spill-over\n');
  // Fixed mtimes so discover()'s "skip files older than the period" is deterministic.
  const recent = (T2 + 3_600_000) / 1000;
  for (const f of [files.mainFile, files.subagentFile, files.sideFile, files.emptyFile]) utimesSync(f, recent, recent);
  utimesSync(files.oldFile, OLD / 1000, OLD / 1000);
  return files;
}

/**
 * Totals for the files inside PERIOD, computed by hand from the lines above.
 * Usage after dedup: m1 opus-5-5 (in 100, out 400, cw5m 1000, cr 50000), m2 sonnet-5-5 (10, 100, cr 1000),
 * m3 unknown (5, 50), m4 haiku-4-5 sidechain (20, 300), m5 opus-5-5 (10, 1000).
 * Cost: m1 0.0234 + m2 0.00112 + m4 0.00152 + m5 0.02004 = 0.04608 USD; m3 is unpriced (5 + 50 tokens).
 * Active time (5 min idle): s1 = 0..105 s + 1200..1320 s = 225 s; s2 = 0..120 s; total 345 s.
 */
export const FIXTURE_EXPECTED = {
  tokens: { input: 145, output: 1850, cacheWrite: 1000, cacheRead: 51_000 },
  naiveOutputSum: 3000, // what summing every streaming line would give (m1 100+200+300+400+400, m2 25+50+75+100, ...)
  costUsd: 0.04608,
  unpricedTokens: 55,
  prompts: 4,
  typedChars: 52, // 'please fix the login bug, thanks' 32 + 'continue' 8 + 'yes' 3 + 'thank you' 9
  medianChars: 8.5,
  sessions: 2,
  projects: 2,
  toolCalls: 6, // Edit, Bash, Agent (Task), mcp, Write, Read (subagent)
  toolResults: 3,
  toolErrors: 1,
  linesAdded: 7, // Edit 4 + Write 3
  linesRemoved: 2,
  editedFiles: 2,
  skippedLines: 2, // '{not json' + the truncated tail
  activeMs: 345_000,
  sessionActiveMs: { s1: 225_000, s2: 120_000 },
  sidechainOutput: 300,
  counters: { continue: 1, yes: 1, please: 1, thanks: 2, interrupt: 1, absolutelyRight: 1 },
} as const;
```

- [ ] **Step 4: Run the test to see it pass**

Run: `npx vitest run test/fixture.test.ts`
Expected: PASS, `1 passed`.

- [ ] **Step 5: Lint and commit**

```bash
npm run format && npm run lint && npm run typecheck
git add test/helpers/fixture.ts test/fixture.test.ts
git commit -m "Test: Add synthetic transcript fixture generator"
```

---

### Task 8: Claude Code adapter

**Files:**
- Create: `src/adapters/claude-code.ts`
- Test: `test/claude-code.test.ts`

**Interfaces:**
- Consumes: `splitLines` (Task 2); `countAssistantPhrases`, `countPromptHabits`, `countWords`, `INTERRUPT_PREFIX`, `startsWithHarnessMarkup` (Task 5); fixture helpers (Task 7); types from Task 1.
- Produces:
```ts
export interface FileContext { project: string; isSubagent: boolean; fallbackSession: string; usageById: Map<string, UsageEvent>; seen: Set<string> }
export function newFileContext(file: SourceFile): FileContext;
export function lineToEvents(line: unknown, ctx: FileContext): Event[];   // usage goes into ctx.usageById, not the return value
export function humanPromptText(line: Record<string, unknown>, sidechain: boolean): string | null;
export function fileExtension(path: string): string | undefined;
export function countLines(s: unknown): number;
export function shortHash(s: string): string;                              // 12 hex chars of sha1
export function discover(opts: DiscoverOptions): Promise<SourceFile[]>;
export function read(file: SourceFile, stats: SourceStats): AsyncGenerator<Event>;
export const claudeCode: AgentAdapter;
```

- [ ] **Step 1: Write the failing test `test/claude-code.test.ts`**

```ts
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { claudeCode, countLines, discover, fileExtension, lineToEvents, newFileContext } from '../src/adapters/claude-code';
import type { Event, SourceFile, SourceStats, ToolEvent, UsageEvent } from '../src/types';
import {
  FIXTURE_EXPECTED, PERIOD, PROJECT_MAIN, assistantLines, syntheticError, systemLine, text, toolResult, toolUse, userPrompt, writeFixtureTree,
} from './helpers/fixture';

const T = Date.parse('2026-10-01T10:00:00Z');
const file = (o: Partial<SourceFile> = {}): SourceFile => ({ path: '/x/s1.jsonl', size: 0, mtimeMs: 0, projectKey: 'proj', isSubagent: false, ...o });
const kinds = (events: Event[]) => events.map((e) => e.kind);

function toolFrom(block: Record<string, unknown>): ToolEvent {
  const [line] = assistantLines({ session: 's1', startTs: T, msgId: 'm1', model: 'm', usage: { input: 0, output: 1 }, blocks: [block] });
  return lineToEvents(line, newFileContext(file())).find((e) => e.kind === 'tool') as ToolEvent;
}

describe('lineToEvents', () => {
  it('turns <synthetic> lines into apiError events with no tokens', () => {
    const ctx = newFileContext(file());
    expect(lineToEvents(syntheticError('s1', T, 429), ctx)).toEqual([{ kind: 'apiError', ts: T, session: 's1', status: 429 }]);
    expect(ctx.usageById.size).toBe(0);
  });

  it('dedups usage by message id keeping the max output', () => {
    const ctx = newFileContext(file());
    const lines = assistantLines({ session: 's1', startTs: T, msgId: 'm1', model: 'claude-opus-5-5', usage: { input: 1, output: 300 }, blocks: [text('a'), text('b'), text('c')] });
    for (const l of [...lines, lines[2]]) lineToEvents(l, ctx);
    expect([...ctx.usageById.values()].map((u) => u.output)).toEqual([300]);
  });

  it('counts a tool_use once even if its line is duplicated, and maps Task to Agent', () => {
    const ctx = newFileContext(file());
    const [line] = assistantLines({ session: 's1', startTs: T, msgId: 'm1', model: 'm', usage: { input: 0, output: 1 }, blocks: [toolUse('t1', 'Task', {})] });
    const first = lineToEvents(line, ctx);
    const again = lineToEvents(line, ctx);
    expect((first.find((e) => e.kind === 'tool') as ToolEvent).name).toBe('Agent');
    expect(again.filter((e) => e.kind === 'tool')).toHaveLength(0);
    expect(kinds(again)).toEqual(['tick']); // the timestamp still feeds active time
  });

  it('groups MCP tools by server', () => {
    const t = toolFrom(toolUse('t1', 'mcp__github__create_issue', { title: 'x' }));
    expect(t.name).toBe('mcp');
    expect(t.mcpServer).toBe('github');
  });

  it('keeps only extension and hash of edited files, and counts lines', () => {
    const edit = toolFrom(toolUse('t1', 'Edit', { file_path: 'C:\\work\\acme\\src\\app.ts', old_string: 'a\nb', new_string: 'a\nb\nc\nd' }));
    expect(edit.fileExt).toBe('ts');
    expect(edit.fileKey).toMatch(/^[0-9a-f]{12}$/);
    expect([edit.linesAdded, edit.linesRemoved]).toEqual([4, 2]);
    const multi = toolFrom(toolUse('t2', 'MultiEdit', { file_path: '/a/b.py', edits: [{ old_string: 'a', new_string: 'b\nc' }, { old_string: 'x\ny', new_string: '' }] }));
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
    expect([countLines(''), countLines('a'), countLines('a\nb'), countLines('a\n'), countLines(undefined)]).toEqual([0, 1, 2, 1, 0]);
  });

  it('recognizes human prompts and skips harness lines (spec §7 stat 10)', () => {
    const one = (line: Record<string, unknown>) => lineToEvents(line, newFileContext(file()));
    const p = one(userPrompt('s1', T, 'please fix it'));
    expect(p).toEqual([{ kind: 'prompt', ts: T, session: 's1', project: 'proj', chars: 13, words: 3, counters: { please: 1 } }]);
    expect(kinds(one(userPrompt('s1', T, 'x', { isMeta: true })))).toEqual(['tick']);
    expect(kinds(one(userPrompt('s1', T, 'x', { isCompactSummary: true })))).toEqual(['tick']);
    expect(kinds(one(userPrompt('s1', T, 'x', { origin: { kind: 'task-notification' } })))).toEqual(['tick']);
    expect(kinds(one(userPrompt('s1', T, 'x', { origin: { kind: 'human' } })))).toEqual(['prompt']);
    expect(kinds(one(userPrompt('s1', T, '<command-name>/clear</command-name>')))).toEqual(['tick']);
    expect(kinds(one(userPrompt('s1', T, [{ type: 'text', text: 'hi' }, { type: 'image', source: {} }])))).toEqual(['prompt']);
    expect(kinds(one(toolResult('s1', T, 'tu1', true)))).toEqual(['toolResult']);
    expect(one(userPrompt('s1', T, '[Request interrupted by user]'))).toEqual([{ kind: 'phrase', ts: T, session: 's1', counters: { interrupt: 1 } }]);
  });

  it('ignores human-looking prompts in sidechains (they are the parent agent talking)', () => {
    expect(kinds(lineToEvents(userPrompt('s1', T, 'continue'), newFileContext(file({ isSubagent: true }))))).toEqual(['tick']);
  });

  it('adds a tick for other timestamped lines and ignores lines without timestamp', () => {
    expect(kinds(lineToEvents(systemLine('s1', T), newFileContext(file())))).toEqual(['tick']);
    expect(lineToEvents({ type: 'mode', mode: 'x' }, newFileContext(file()))).toEqual([]);
    expect(lineToEvents(42, newFileContext(file()))).toEqual([]);
  });
});

describe('discover', () => {
  it('lists only jsonl under projects/, skipping files older than the period', async () => {
    const root = mkdtempSync(join(tmpdir(), 'br-cc-'));
    const fx = writeFixtureTree(root);
    const files = await discover({ configDir: root, sinceMs: PERIOD.sinceMs });
    expect(files.map((f) => f.path).sort()).toEqual([fx.mainFile, fx.subagentFile, fx.sideFile, fx.emptyFile].sort());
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
    expect(await discover({ configDir: join(tmpdir(), `br-missing-${Date.now()}`), sinceMs: 0 })).toEqual([]);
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

    // Privacy boundary: apart from the project folder key (anonymized later by aggregate),
    // nothing from the transcript text, paths, commands or branches survives.
    const json = JSON.stringify(events, (k, v) => (k === 'project' ? undefined : v));
    for (const secret of ['secret', 'login', 'acme', 'README', 'app.ts', 'db.py', '.env', 'cat ', 'feature/', 'C:\\\\']) {
      expect(json).not.toContain(secret);
    }
  });
});
```

- [ ] **Step 2: Run the test to see it fail**

Run: `npx vitest run test/claude-code.test.ts`
Expected: FAIL with `Failed to resolve import "../src/adapters/claude-code"`.

- [ ] **Step 3: Write `src/adapters/claude-code.ts`**

```ts
/**
 * What: the Claude Code adapter: finds transcript files and turns each JSONL line into normalized Events.
 * Why: this file is the privacy boundary (spec §5.3). Prompt text, tool inputs and
 * paths are read here and immediately reduced to numbers, tool names, extensions
 * and short hashes; nothing after this file ever sees transcript text.
 */
import { createHash } from 'node:crypto';
import { readdir, stat } from 'node:fs/promises';
import { basename, join, relative, sep } from 'node:path';
import { splitLines } from '../jsonl';
import type { AgentAdapter, DiscoverOptions, Event, SourceFile, SourceStats, ToolEvent, UsageEvent } from '../types';
import { INTERRUPT_PREFIX, countAssistantPhrases, countPromptHabits, countWords, startsWithHarnessMarkup } from '../vocab';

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
      found.push({ path: full, size: st.size, mtimeMs: st.mtimeMs, projectKey: parts[0], isSubagent: parts.includes('subagents') });
    }
  }

  await walk(projectsDir);
  return found.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

// ---------------------------------------------------------------- one line -> events

export interface FileContext {
  project: string;
  isSubagent: boolean;
  fallbackSession: string;
  usageById: Map<string, UsageEvent>; // filled per line, emitted at the end of the file
  seen: Set<string>; // tool_use ids and text-block hashes already counted
}

export function newFileContext(file: SourceFile): FileContext {
  return { project: file.projectKey, isSubagent: file.isSubagent, fallbackSession: basename(file.path, '.jsonl'), usageById: new Map(), seen: new Set() };
}

export function lineToEvents(line: unknown, ctx: FileContext): Event[] {
  if (!isObj(line)) return [];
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

function assistantEvents(line: Obj, ctx: FileContext, ts: number, session: string, sidechain: boolean): Event[] {
  const msg = isObj(line.message) ? line.message : {};
  const model = str(msg.model) ?? 'unknown';
  // <synthetic> lines are client-side placeholders for API errors: zero tokens, counted as errors (research 01 §3.3).
  if (model === '<synthetic>' || line.isApiErrorMessage === true) {
    const status = typeof line.apiErrorStatus === 'number' ? line.apiErrorStatus : line.error === 'rate_limit' ? 429 : undefined;
    return [{ kind: 'apiError', ts, session, status }];
  }
  const id = str(msg.id) ?? str(line.requestId) ?? `${session}:${ts}`;
  if (isObj(msg.usage)) {
    // Streaming writes the same message on several lines with growing output_tokens: keep the max (research 01 §3.1).
    const usage: UsageEvent = { kind: 'usage', ts, session, project: ctx.project, sidechain, id, model, ...tokenCounts(msg.usage) };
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
      events.push(toolEvent(block, ts, session, ctx.project, sidechain));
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

function toolEvent(block: Obj, ts: number, session: string, project: string, sidechain: boolean): ToolEvent {
  const rawName = (str(block.name) ?? 'unknown').slice(0, 64);
  const input = isObj(block.input) ? block.input : {};
  // The subagent tool is 'Task' in older Claude Code versions and 'Agent' in newer ones (research 01 §2).
  const event: ToolEvent = { kind: 'tool', ts, session, project, sidechain, name: rawName === 'Task' ? 'Agent' : rawName };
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

function userEvents(line: Obj, ctx: FileContext, ts: number, session: string, sidechain: boolean): Event[] {
  const events: Event[] = [];
  const content = isObj(line.message) ? line.message.content : undefined;
  if (Array.isArray(content)) {
    for (const block of content) {
      if (isObj(block) && block.type === 'tool_result') events.push({ kind: 'toolResult', ts, session, isError: block.is_error === true });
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
  events.push({ kind: 'prompt', ts, session, project: ctx.project, chars: text.length, words: countWords(text), counters: countPromptHabits(text) });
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
  // Usage goes last: only at the end of the file do we know the final output_tokens of each message.
  yield* ctx.usageById.values();
}

export const claudeCode: AgentAdapter = { id: 'claude-code', displayName: 'Claude Code', discover, read };
```

- [ ] **Step 4: Run the test to see it pass**

Run: `npx vitest run test/claude-code.test.ts`
Expected: PASS (all tests green, 0 failed).

- [ ] **Step 5: Lint and commit**

```bash
npm run format && npm run lint && npm run typecheck
git add src/adapters/claude-code.ts test/claude-code.test.ts
git commit -m "Feat: Add Claude Code adapter with dedup and privacy boundary"
```

---

### Task 9: Aggregate

**Files:**
- Create: `src/aggregate.ts`, `test/helpers/pipeline.ts`
- Test: `test/aggregate.test.ts`

**Interfaces:**
- Consumes: `activeGaps` (Task 3), `localParts`, `addDays`, `daysBetween`, `WEEKDAY_NAMES` (Task 3), `modelFamily`, `usageCostUsd`, `PRICES` (Task 4), `isCodeExt` (Task 5), `pickPersona`, `formatCount` (Task 6), `claudeCode` (Task 8), fixture (Task 7), all types (Task 1).
- Produces:
```ts
// src/aggregate.ts
export function aggregate(events: Event[], opts: Options, source: SourceStats): Wrapped;
export function median(values: number[]): number;
export function projectAlias(index: number): string;                   // 0 -> 'Project A', 26 -> 'Project 27'
export function streaks(days: string[], todayKey: string): { longest: number; current: number };
// test/helpers/pipeline.ts
export function tmpDir(prefix?: string): string;
export function testOptions(o?: Partial<Options>): Options;            // PERIOD, 5 min idle, UTC, PRICES
export function readEvents(configDir: string, sinceMs?: number): Promise<{ events: Event[]; stats: SourceStats }>;
```

- [ ] **Step 1: Write `test/helpers/pipeline.ts`**

```ts
/**
 * What: small helpers shared by integration tests (options, reading the fixture tree, temp folders).
 * Why: keeps each test file focused on what it checks.
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { claudeCode } from '../../src/adapters/claude-code';
import { DEFAULT_IDLE_MS } from '../../src/constants';
import { PRICES } from '../../src/prices';
import type { Event, Options, SourceStats } from '../../src/types';
import { PERIOD } from './fixture';

export function tmpDir(prefix = 'br-'): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

export function testOptions(o: Partial<Options> = {}): Options {
  return { sinceMs: PERIOD.sinceMs, untilMs: PERIOD.untilMs, idleMs: DEFAULT_IDLE_MS, tz: 'UTC', includeNames: false, prices: PRICES, demo: false, ...o };
}

export async function readEvents(configDir: string, sinceMs = PERIOD.sinceMs): Promise<{ events: Event[]; stats: SourceStats }> {
  const stats: SourceStats = { files: 0, lines: 0, skippedLines: 0, bytes: 0 };
  const events: Event[] = [];
  for (const file of await claudeCode.discover({ configDir, sinceMs })) {
    for await (const e of claudeCode.read(file, stats)) events.push(e);
  }
  return { events, stats };
}
```

- [ ] **Step 2: Write the failing test `test/aggregate.test.ts`**

```ts
import { describe, expect, it } from 'vitest';
import { aggregate, median, projectAlias, streaks } from '../src/aggregate';
import type { Event, SourceStats, UsageEvent, Wrapped } from '../src/types';
import { FIXTURE_EXPECTED, PERIOD, PROJECT_MAIN, writeFixtureTree } from './helpers/fixture';
import { readEvents, testOptions, tmpDir } from './helpers/pipeline';

const noSource: SourceStats = { files: 0, lines: 0, skippedLines: 0, bytes: 0 };
const T = Date.parse('2026-10-01T10:00:00Z');
const MIN = 60_000;
const usage = (o: Partial<UsageEvent>): UsageEvent => ({
  kind: 'usage', ts: T, session: 's1', project: 'p1', sidechain: false, id: 'm1', model: 'claude-opus-5-5',
  input: 0, output: 0, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0, ...o,
});
const prompt = (ts: number, session = 's1', project = 'p1'): Event => ({ kind: 'prompt', ts, session, project, chars: 10, words: 2, counters: {} });

function nonFinite(v: unknown, path = '$'): string[] {
  if (typeof v === 'number') return Number.isFinite(v) ? [] : [path];
  if (Array.isArray(v)) return v.flatMap((x, i) => nonFinite(x, `${path}[${i}]`));
  if (v && typeof v === 'object') return Object.entries(v).flatMap(([k, x]) => nonFinite(x, `${path}.${k}`));
  return [];
}

async function fixtureWrapped(o: Parameters<typeof testOptions>[0] = {}): Promise<Wrapped> {
  const root = tmpDir();
  writeFixtureTree(root);
  const { events, stats } = await readEvents(root);
  return aggregate(events, testOptions(o), stats);
}

describe('helpers', () => {
  it('median', () => {
    expect([median([]), median([3, 1, 2]), median([4, 1, 3, 2])]).toEqual([0, 2, 2.5]);
  });
  it('projectAlias', () => {
    expect([projectAlias(0), projectAlias(25), projectAlias(26)]).toEqual(['Project A', 'Project Z', 'Project 27']);
  });
  it('streaks', () => {
    expect(streaks(['2026-10-01', '2026-10-02', '2026-10-04'], '2026-10-05')).toEqual({ longest: 2, current: 1 });
    expect(streaks(['2026-10-01', '2026-10-02'], '2026-10-10')).toEqual({ longest: 2, current: 0 });
    expect(streaks([], '2026-10-10')).toEqual({ longest: 0, current: 0 });
  });
});

describe('aggregate on hand-built events', () => {
  it('keeps only events inside [since, until)', () => {
    const w = aggregate([prompt(PERIOD.sinceMs - 1), prompt(PERIOD.sinceMs), prompt(PERIOD.untilMs)], testOptions(), noSource);
    expect(w.prompts.count).toBe(1);
  });

  it('dedups the same message id across files keeping the max output', () => {
    const w = aggregate([usage({ output: 100 }), usage({ output: 300 }), prompt(T)], testOptions(), noSource);
    expect(w.tokens.output).toBe(300);
  });

  it('hides project and MCP names unless includeNames', () => {
    const events: Event[] = [
      prompt(T, 's1', 'secret-client'), prompt(T + MIN, 's1', 'secret-client'),
      { kind: 'tool', ts: T + MIN, session: 's1', project: 'secret-client', sidechain: false, name: 'mcp', mcpServer: 'internal-crm' },
    ];
    const hidden = aggregate(events, testOptions(), noSource);
    expect(JSON.stringify(hidden)).not.toMatch(/secret-client|internal-crm/);
    expect(hidden.sessions.longest?.project).toBe('Project A');
    const shown = aggregate(events, testOptions({ includeNames: true }), noSource);
    expect(shown.projects.top?.[0].name).toBe('secret-client');
    expect(shown.tools.mcp.names).toEqual(['internal-crm']);
  });

  it('handles a month with zero tokens', () => {
    const w = aggregate([prompt(T), prompt(T + MIN)], testOptions(), noSource);
    expect(w.tokens).toEqual({ input: 0, output: 0, cacheWrite: 0, cacheRead: 0, outputPerTypedToken: 0 });
    expect(w.cost.totalUsd).toBe(0);
    expect(w.models).toEqual([]);
    expect(nonFinite(w)).toEqual([]);
  });

  it('warns when more than 1% of lines were skipped', () => {
    const w = aggregate([prompt(T)], testOptions(), { files: 1, lines: 100, skippedLines: 2, bytes: 1 });
    expect(w.warnings.join('\n')).toMatch(/2 of 100 lines/);
  });

  it('flags limited retention for --all', () => {
    const w = aggregate([prompt(T)], testOptions({ sinceMs: 0 }), noSource);
    expect(w.period.retentionLimited).toBe(true);
    expect(w.period.startDay).toBe('2026-10-01');
    expect(w.warnings.join('\n')).toMatch(/cleanupPeriodDays/);
  });

  it('computes value vs plan', () => {
    const w = aggregate([usage({ output: 1000 }), prompt(T)], testOptions({ planUsdPerMonth: 0.01 }), noSource);
    expect(w.cost.planUsd).toBe(0.01);
    expect(w.cost.vsPlan).toBeCloseTo(2, 10); // 1000 output tokens * $20/MTok = $0.02
  });
});

describe('aggregate on the synthetic fixture', () => {
  it('matches the hand-computed totals', async () => {
    const w = await fixtureWrapped();
    const { tokens } = w;
    expect({ input: tokens.input, output: tokens.output, cacheWrite: tokens.cacheWrite, cacheRead: tokens.cacheRead }).toEqual(FIXTURE_EXPECTED.tokens);
    expect(tokens.outputPerTypedToken).toBeCloseTo(1850 / (52 / 4), 10);
    expect(w.sessions.count).toBe(FIXTURE_EXPECTED.sessions);
    expect(w.prompts).toEqual({ count: 4, medianChars: 8.5, typedChars: 52 });
    expect(w.activeMs).toBe(FIXTURE_EXPECTED.activeMs);
    expect(w.sessions.longest?.activeMs).toBe(FIXTURE_EXPECTED.sessionActiveMs.s1);
    expect(w.tools.total).toBe(FIXTURE_EXPECTED.toolCalls);
    expect(w.tools.errorRate).toBeCloseTo(1 / 3, 10);
    expect(w.tools.mcp).toEqual({ servers: 1, calls: 1 });
    expect(w.subagents.calls).toBe(1);
    expect(w.subagents.share).toBeCloseTo(300 / 1850, 10);
    expect(w.edits).toEqual({ linesAdded: 7, linesRemoved: 2, files: 2, languages: [{ ext: 'ts', share: 1 }] });
    expect(w.counters).toEqual(FIXTURE_EXPECTED.counters);
    expect(w.apiErrors).toEqual({ total: 1, rateLimits: 1 });
    expect(w.projects.count).toBe(FIXTURE_EXPECTED.projects);
    expect(w.source.skippedLines).toBe(FIXTURE_EXPECTED.skippedLines);
    expect(w.persona.title).toBe('Conductor'); // 1 Agent call for 4 prompts
  });

  it('prices the fixture and reports unpriced tokens', async () => {
    const w = await fixtureWrapped();
    expect(w.cost.totalUsd).toBeCloseTo(FIXTURE_EXPECTED.costUsd, 8);
    expect(w.cost.unpricedTokens).toBe(FIXTURE_EXPECTED.unpricedTokens);
    expect(w.models.find((m) => m.family === 'other')?.costUsd).toBeNull();
    expect(w.models.map((m) => m.family)).toEqual(['opus', 'haiku', 'sonnet', 'other']);
    expect(w.warnings.join('\n')).toMatch(/not priced/);
  });

  it('computes the rhythm in UTC', async () => {
    const w = await fixtureWrapped();
    expect(w.rhythm.hourMs[10]).toBe(225_000);
    expect(w.rhythm.hourMs[23]).toBe(120_000);
    expect(w.rhythm.weekdayMs[3]).toBe(225_000); // Thursday
    expect(w.rhythm.weekdayMs[4]).toBe(120_000); // Friday
    expect(w.rhythm.dayMs).toEqual({ '2026-10-01': 225_000, '2026-10-02': 120_000 });
    expect([w.rhythm.busiestHour, w.rhythm.busiestDay]).toEqual([10, 'Thu']);
    expect([w.rhythm.longestStreak, w.rhythm.currentStreak, w.rhythm.activeDays, w.rhythm.lateNightSessions]).toEqual([2, 0, 2, 0]);
    expect(w.period.label).toBe('2026-09-11 .. 2026-10-10');
  });

  it('counts a late-night session in Europe/Rome but not in UTC', async () => {
    const w = await fixtureWrapped({ tz: 'Europe/Rome' });
    expect(w.rhythm.lateNightSessions).toBe(1); // 23:30 UTC = 01:30 in Rome
    expect(Object.keys(w.rhythm.dayMs)).toEqual(['2026-10-01', '2026-10-03']);
    expect(w.rhythm.longestStreak).toBe(1);
  });

  it('uses local days in Pacific/Auckland (UTC+13)', async () => {
    const w = await fixtureWrapped({ tz: 'Pacific/Auckland' });
    expect(Object.keys(w.rhythm.dayMs)).toEqual(['2026-10-01', '2026-10-03']);
    expect(w.rhythm.hourMs[23]).toBe(225_000);
    expect(w.rhythm.hourMs[12]).toBe(120_000);
  });

  it('hides names by default and shows them with includeNames', async () => {
    const hidden = JSON.stringify(await fixtureWrapped());
    for (const s of ['secret', 'acme', 'side-project', 'github', 'login']) expect(hidden).not.toContain(s);
    const shown = await fixtureWrapped({ includeNames: true });
    expect(shown.projects.top?.map((p) => p.name)).toContain(PROJECT_MAIN);
    expect(shown.tools.mcp.names).toEqual(['github']);
  });

  it('is deterministic and independent of event order', async () => {
    const root = tmpDir();
    writeFixtureTree(root);
    const { events, stats } = await readEvents(root);
    const shuffled = [...events];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = (i * 7919) % (i + 1); // fixed pseudo-shuffle, no Math.random in tests
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    expect(JSON.stringify(aggregate(shuffled, testOptions(), stats))).toBe(JSON.stringify(aggregate(events, testOptions(), stats)));
  });
});
```

Model order check: opus output 1400, haiku 300, sonnet 100, other 50 -> `['opus', 'haiku', 'sonnet', 'other']`.

- [ ] **Step 3: Run the test to see it fail**

Run: `npx vitest run test/aggregate.test.ts`
Expected: FAIL with `Failed to resolve import "../src/aggregate"`.

- [ ] **Step 4: Write `src/aggregate.ts`**

```ts
/**
 * What: turns the list of normalized Events into the Wrapped summary (every number we show).
 * Why: it is a pure function, no I/O and no clock, so the same events always give
 * byte-identical JSON; that makes it testable and trustworthy. The definition of
 * every statistic is in spec §7; comments point to the matching item.
 */
import { activeGaps } from './active-time';
import { APP_NAME, CHARS_PER_TOKEN, DAY_MS, NIGHT_END_HOUR, RETENTION_DAYS, SKIPPED_WARN_RATIO, VERSION } from './constants';
import { formatCount } from './format';
import { pickPersona } from './persona';
import { modelFamily, usageCostUsd } from './prices';
import { WEEKDAY_NAMES, addDays, daysBetween, localParts } from './time';
import {
  COUNTER_IDS, type CounterId, type Event, type ModelFamily, type Options, type PromptEvent,
  type SessionStats, type SourceStats, type UsageEvent, type Wrapped,
} from './types';
import { isCodeExt } from './vocab';

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0);
// Round money to 1e-6 USD so float noise never changes the JSON.
const roundUsd = (x: number) => Math.round(x * 1e6) / 1e6;

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

export function projectAlias(index: number): string {
  return index < 26 ? `Project ${String.fromCharCode(65 + index)}` : `Project ${index + 1}`;
}

/** Streaks of consecutive local days. The current streak is alive only if it reaches today or yesterday. */
export function streaks(days: string[], todayKey: string): { longest: number; current: number } {
  let longest = 0;
  let run = 0;
  let prev: string | null = null;
  for (const day of [...new Set(days)].sort()) {
    run = prev !== null && daysBetween(prev, day) === 1 ? run + 1 : 1;
    longest = Math.max(longest, run);
    prev = day;
  }
  const alive = prev !== null && (prev === todayKey || prev === addDays(todayKey, -1));
  return { longest, current: alive ? run : 0 };
}

function indexOfMax(xs: number[]): number {
  let best = 0;
  for (let i = 1; i < xs.length; i++) if (xs[i] > xs[best]) best = i;
  return best;
}

interface SessionAcc { ts: number[]; project: string; projectTs: number; prompts: number; output: number; tools: number; firstPromptTs: number }

export function aggregate(allEvents: Event[], opts: Options, source: SourceStats): Wrapped {
  const events = allEvents.filter((e) => e.ts >= opts.sinceMs && e.ts < opts.untilMs);
  const warnings: string[] = [];

  // Usage: dedup across files by message id (spec §12 safety net for resumed sessions), then
  // sort by id so float sums happen in the same order whatever the input order.
  const usageById = new Map<string, UsageEvent>();
  for (const e of events) {
    if (e.kind !== 'usage') continue;
    const prev = usageById.get(e.id);
    if (!prev || e.output > prev.output) usageById.set(e.id, e);
  }
  const usage = [...usageById.values()].sort((a, b) => byText(a.id, b.id));

  // Stat 1: active time on ONE global timeline, so parallel sessions are not counted twice.
  let firstEventMs: number | null = null;
  let lastEventMs: number | null = null;
  for (const e of events) {
    if (firstEventMs === null || e.ts < firstEventMs) firstEventMs = e.ts;
    if (lastEventMs === null || e.ts > lastEventMs) lastEventMs = e.ts;
  }
  const hourMs = new Array<number>(24).fill(0);
  const weekdayMs = new Array<number>(7).fill(0);
  const dayTotals: Record<string, number> = {};
  let activeMs = 0;
  for (const gap of activeGaps(events.map((e) => e.ts), opts.idleMs)) {
    activeMs += gap.ms;
    const local = localParts(gap.startMs, opts.tz); // a gap is credited to the hour/day where it starts (stat 8)
    hourMs[local.hour] += gap.ms;
    weekdayMs[local.weekday] += gap.ms;
    dayTotals[local.date] = (dayTotals[local.date] ?? 0) + gap.ms;
  }
  const dayMs: Record<string, number> = {};
  for (const key of Object.keys(dayTotals).sort()) dayMs[key] = dayTotals[key];

  // Stat 2: sessions = distinct sessionId; each gets its own gap-based active time.
  const sessionAcc = new Map<string, SessionAcc>();
  const accFor = (id: string): SessionAcc => {
    let acc = sessionAcc.get(id);
    if (!acc) {
      acc = { ts: [], project: '', projectTs: Number.POSITIVE_INFINITY, prompts: 0, output: 0, tools: 0, firstPromptTs: Number.POSITIVE_INFINITY };
      sessionAcc.set(id, acc);
    }
    return acc;
  };
  for (const e of events) {
    const acc = accFor(e.session);
    acc.ts.push(e.ts);
    // A session belongs to the project of its earliest event that has one (ties: alphabetical, for determinism).
    if ('project' in e && e.project && (e.ts < acc.projectTs || (e.ts === acc.projectTs && e.project < acc.project))) {
      acc.project = e.project;
      acc.projectTs = e.ts;
    }
    if (e.kind === 'prompt') {
      acc.prompts++;
      acc.firstPromptTs = Math.min(acc.firstPromptTs, e.ts);
    }
    if (e.kind === 'tool') acc.tools++;
  }
  for (const u of usage) accFor(u.session).output += u.output;

  const sessionStats: SessionStats[] = [];
  const projectActive = new Map<string, number>();
  for (const [id, acc] of sessionAcc) {
    let startMs = Number.POSITIVE_INFINITY;
    let endMs = Number.NEGATIVE_INFINITY;
    for (const t of acc.ts) {
      startMs = Math.min(startMs, t);
      endMs = Math.max(endMs, t);
    }
    const active = sum(activeGaps(acc.ts, opts.idleMs).map((g) => g.ms));
    sessionStats.push({ id, project: acc.project, startMs, endMs, activeMs: active, prompts: acc.prompts, outputTokens: acc.output, toolCalls: acc.tools });
    if (acc.project) projectActive.set(acc.project, (projectActive.get(acc.project) ?? 0) + active);
  }
  // Projects are named "Project A, B, ..." by decreasing active time unless the user opts in (stat 12).
  const projectRank = [...projectActive.entries()].sort((a, b) => b[1] - a[1] || byText(a[0], b[0]));
  const shownName = new Map(projectRank.map(([name], i) => [name, opts.includeNames ? name : projectAlias(i)]));
  // Stat 2: "longest" = most active time, not the widest wall-clock span.
  sessionStats.sort((a, b) => b.activeMs - a.activeMs || byText(a.id, b.id));
  const top = sessionStats[0];
  const longest = top ? { ...top, project: shownName.get(top.project) ?? '' } : null;

  // Stat 10: human prompts, median length (long tail, so not the mean).
  const prompts = events.filter((e): e is PromptEvent => e.kind === 'prompt');
  const typedChars = sum(prompts.map((p) => p.chars));

  // Stats 3-5: tokens, API-equivalent cost, model mix.
  let input = 0;
  let output = 0;
  let cacheWrite = 0;
  let cacheRead = 0;
  let sidechainOutput = 0;
  let totalUsd = 0;
  let unpricedTokens = 0;
  const families = new Map<ModelFamily, { output: number; cost: number; priced: boolean }>();
  for (const u of usage) {
    input += u.input;
    output += u.output;
    cacheWrite += u.cacheWrite5m + u.cacheWrite1h;
    cacheRead += u.cacheRead;
    if (u.sidechain) sidechainOutput += u.output;
    const family = modelFamily(u.model);
    const row = families.get(family) ?? { output: 0, cost: 0, priced: false };
    families.set(family, row);
    row.output += u.output;
    const cost = usageCostUsd(u, opts.prices);
    if (cost === null) {
      unpricedTokens += u.input + u.output + u.cacheWrite5m + u.cacheWrite1h + u.cacheRead;
    } else {
      totalUsd += cost;
      row.cost += cost;
      row.priced = true;
    }
  }
  const models = [...families.entries()]
    .map(([family, r]) => ({ family, share: output > 0 ? r.output / output : 0, output: r.output, costUsd: r.priced ? roundUsd(r.cost) : null }))
    .sort((a, b) => b.output - a.output || byText(a.family, b.family));

  // Stats 6, 7, 9: tools, subagents, edits.
  const toolCounts = new Map<string, number>();
  const mcpServers = new Set<string>();
  const editedFiles = new Set<string>();
  const extCounts = new Map<string, number>();
  let mcpCalls = 0;
  let agentCalls = 0;
  let linesAdded = 0;
  let linesRemoved = 0;
  let toolResults = 0;
  let toolErrors = 0;
  for (const e of events) {
    if (e.kind === 'toolResult') {
      toolResults++;
      if (e.isError) toolErrors++;
    }
    if (e.kind !== 'tool') continue;
    toolCounts.set(e.name, (toolCounts.get(e.name) ?? 0) + 1);
    if (e.name === 'mcp') {
      mcpCalls++;
      if (e.mcpServer) mcpServers.add(e.mcpServer);
    }
    if (e.name === 'Agent') agentCalls++;
    if (e.linesAdded !== undefined || e.linesRemoved !== undefined) {
      linesAdded += e.linesAdded ?? 0;
      linesRemoved += e.linesRemoved ?? 0;
      if (e.fileKey) editedFiles.add(e.fileKey);
      if (e.fileExt && isCodeExt(e.fileExt)) extCounts.set(e.fileExt, (extCounts.get(e.fileExt) ?? 0) + 1);
    }
  }
  const toolTotal = sum([...toolCounts.values()]);
  const extTotal = sum([...extCounts.values()]);
  const subagentShare = output > 0 ? sidechainOutput / output : 0;

  // Stat 8: rhythm (local timezone).
  const todayKey = localParts(opts.untilMs - 1, opts.tz).date;
  const promptDays = prompts.map((p) => localParts(p.ts, opts.tz).date);
  const streak = streaks(promptDays, todayKey);
  let lateNightSessions = 0;
  for (const acc of sessionAcc.values()) {
    if (acc.firstPromptTs !== Number.POSITIVE_INFINITY && localParts(acc.firstPromptTs, opts.tz).hour < NIGHT_END_HOUR) lateNightSessions++;
  }

  // Stat 11: counters.
  const counters = Object.fromEntries(COUNTER_IDS.map((id) => [id, 0])) as Record<CounterId, number>;
  for (const e of events) {
    if (e.kind !== 'prompt' && e.kind !== 'phrase') continue;
    for (const id of COUNTER_IDS) counters[id] += e.counters[id] ?? 0;
  }

  // Stat 12: API errors (429 = rate limit).
  const apiErrorEvents = events.filter((e) => e.kind === 'apiError');
  const rateLimits = apiErrorEvents.filter((e) => e.kind === 'apiError' && e.status === 429).length;

  // Period and warnings.
  const effectiveSince = opts.sinceMs > 0 ? opts.sinceMs : (firstEventMs ?? opts.sinceMs);
  const startDay = localParts(effectiveSince, opts.tz).date;
  const periodDays = (opts.untilMs - opts.sinceMs) / DAY_MS;
  const retentionLimited = firstEventMs !== null && periodDays > RETENTION_DAYS && firstEventMs - opts.sinceMs > DAY_MS;
  if (retentionLimited && firstEventMs !== null) {
    warnings.push(
      `Data starts on ${localParts(firstEventMs, opts.tz).date}: Claude Code deletes transcripts after cleanupPeriodDays (default 30). Raise it in ~/.claude/settings.json to keep more history.`,
    );
  }
  if (source.lines > 0 && source.skippedLines / source.lines > SKIPPED_WARN_RATIO) {
    warnings.push(`${source.skippedLines} of ${source.lines} lines could not be read and were skipped.`);
  }
  if (unpricedTokens > 0) {
    warnings.push(`${formatCount(unpricedTokens)} tokens from models missing in the price table were not priced.`);
  }

  const plan = opts.planUsdPerMonth ?? null;
  const persona = pickPersona({
    activeMs,
    nightMs: sum(hourMs.slice(0, NIGHT_END_HOUR)),
    weekendMs: weekdayMs[5] + weekdayMs[6],
    subagentShare,
    agentCalls,
    prompts: prompts.length,
    longestSessionMs: longest?.activeMs ?? 0,
    medianSessionMs: median(sessionStats.map((s) => s.activeMs)),
    sessions: sessionStats.length,
  });

  return {
    app: { name: APP_NAME, version: VERSION, demo: opts.demo },
    period: {
      sinceMs: opts.sinceMs, untilMs: opts.untilMs, label: `${startDay} .. ${todayKey}`,
      startDay, endDay: todayKey, firstEventMs, retentionLimited,
    },
    source: { ...source },
    activeMs,
    wallClockMs: firstEventMs !== null && lastEventMs !== null ? lastEventMs - firstEventMs : 0,
    sessions: { count: sessionStats.length, longest, medianActiveMs: median(sessionStats.map((s) => s.activeMs)) },
    prompts: { count: prompts.length, medianChars: median(prompts.map((p) => p.chars)), typedChars },
    tokens: {
      input, output, cacheWrite, cacheRead,
      // "the model wrote N times more than you" (stat 10): typed chars converted to rough tokens.
      outputPerTypedToken: typedChars > 0 ? output / (typedChars / CHARS_PER_TOKEN) : null,
    },
    models,
    cost: {
      totalUsd: roundUsd(totalUsd), unpricedTokens, priceTableDate: opts.prices.date,
      planUsd: plan, vsPlan: plan && plan > 0 ? totalUsd / plan : null,
    },
    tools: {
      top: [...toolCounts.entries()].sort((a, b) => b[1] - a[1] || byText(a[0], b[0])).slice(0, 5).map(([name, calls]) => ({ name, calls })),
      total: toolTotal,
      errorRate: toolResults > 0 ? toolErrors / toolResults : 0,
      mcp: { servers: mcpServers.size, calls: mcpCalls, ...(opts.includeNames ? { names: [...mcpServers].sort() } : {}) },
    },
    subagents: { calls: agentCalls, share: subagentShare },
    edits: {
      linesAdded, linesRemoved, files: editedFiles.size,
      languages: [...extCounts.entries()].sort((a, b) => b[1] - a[1] || byText(a[0], b[0])).slice(0, 5).map(([ext, n]) => ({ ext, share: n / extTotal })),
    },
    rhythm: {
      hourMs, weekdayMs, dayMs,
      busiestHour: indexOfMax(hourMs), busiestDay: WEEKDAY_NAMES[indexOfMax(weekdayMs)], lateNightSessions,
      longestStreak: streak.longest, currentStreak: streak.current, activeDays: new Set(promptDays).size,
    },
    counters,
    apiErrors: { total: apiErrorEvents.length, rateLimits },
    projects: {
      count: projectActive.size,
      ...(opts.includeNames ? { top: projectRank.slice(0, 5).map(([name, ms]) => ({ name, activeMs: ms })) } : {}),
    },
    persona,
    warnings,
  };
}
```

- [ ] **Step 5: Run the test to see it pass**

Run: `npx vitest run test/aggregate.test.ts`
Expected: PASS (all tests green, 0 failed). If `matches the hand-computed totals` fails, re-derive the number from the comment above `FIXTURE_EXPECTED` in `test/helpers/fixture.ts` before touching code: the fixture numbers are the source of truth.

- [ ] **Step 6: Run the whole suite, lint, commit**

```bash
npm test && npm run format && npm run lint && npm run typecheck
git add src/aggregate.ts test/helpers/pipeline.ts test/aggregate.test.ts
git commit -m "Feat: Add pure aggregate from events to receipt data"
```
Expected: `npm test` all files pass.

---

### Task 10: Demo events

**Files:**
- Create: `src/demo.ts`
- Test: `test/demo.test.ts`

**Interfaces:**
- Consumes: `DAY_MS` (Task 1), `Event` (Task 1); in tests `aggregate` (Task 9), `testOptions` (Task 9).
- Produces:
```ts
export function rng(seed: number): () => number;                         // mulberry32, values in [0, 1)
export function demoEvents(seed: number, sinceMs: number, untilMs: number): Event[];
```

- [ ] **Step 1: Write the failing test `test/demo.test.ts`**

```ts
import { describe, expect, it } from 'vitest';
import { aggregate } from '../src/aggregate';
import { demoEvents, rng } from '../src/demo';
import { testOptions } from './helpers/pipeline';

const since = Date.parse('2026-09-11T00:00:00Z');
const until = Date.parse('2026-10-11T00:00:00Z');
const noSource = { files: 0, lines: 0, skippedLines: 0, bytes: 0 };

describe('demo events', () => {
  it('rng is seeded and stays in [0, 1)', () => {
    const a = rng(1);
    const b = rng(1);
    for (let i = 0; i < 1000; i++) {
      const x = a();
      expect(x).toBe(b());
      expect(x >= 0 && x < 1).toBe(true);
    }
  });

  it('is deterministic per seed and differs between seeds', () => {
    expect(JSON.stringify(demoEvents(42, since, until))).toBe(JSON.stringify(demoEvents(42, since, until)));
    expect(JSON.stringify(demoEvents(42, since, until))).not.toBe(JSON.stringify(demoEvents(7, since, until)));
  });

  it('keeps every event inside the period', () => {
    for (const e of demoEvents(42, since, until)) expect(e.ts >= since && e.ts < until).toBe(true);
  });

  it('produces a believable month', () => {
    const w = aggregate(demoEvents(42, since, until), testOptions({ sinceMs: since, untilMs: until, demo: true }), noSource);
    expect(w.app.demo).toBe(true);
    expect(w.sessions.count).toBeGreaterThan(20);
    expect(w.prompts.count).toBeGreaterThan(100);
    expect(w.activeMs).toBeGreaterThan(10 * 3_600_000);
    expect(w.cost.totalUsd).toBeGreaterThan(1);
    expect(w.cost.unpricedTokens).toBe(0);
    expect(w.tools.top).toHaveLength(5);
    expect(w.counters.continue).toBeGreaterThan(0);
    expect(w.models.map((m) => m.family)).toContain('opus');
    expect(w.rhythm.longestStreak).toBeGreaterThanOrEqual(2);
  });
});
```

- [ ] **Step 2: Run the test to see it fail**

Run: `npx vitest run test/demo.test.ts`
Expected: FAIL with `Failed to resolve import "../src/demo"`.

- [ ] **Step 3: Write `src/demo.ts`**

```ts
/**
 * What: deterministic fake Events for --demo (screenshots, README images, CI).
 * Why: anyone can see a receipt without transcripts, and CI renders real images
 * with zero private data. Same seed = same events (Math.random cannot be seeded).
 */
import { DAY_MS } from './constants';
import type { Counters, Event } from './types';

/** mulberry32: a tiny public-domain seeded PRNG. Returns numbers in [0, 1). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Real model ids so the demo goes through the real price table.
const MODELS = ['claude-opus-5-5', 'claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-4-5-20251001'];
const TOOLS = ['Bash', 'Bash', 'Bash', 'Edit', 'Edit', 'Read', 'Read', 'Grep', 'Write', 'Agent', 'mcp'];
const EXTENSIONS = ['ts', 'ts', 'tsx', 'py', 'css', 'md', 'rs'];
const PROJECTS = ['demo-app', 'demo-api', 'demo-site', 'demo-cli'];
const HOUR = 3_600_000;

export function demoEvents(seed: number, sinceMs: number, untilMs: number): Event[] {
  const r = rng(seed);
  function pick<T>(xs: T[]): T {
    return xs[Math.floor(r() * xs.length)];
  }
  const events: Event[] = [];
  let messageNo = 0;
  // Fake data: days start at UTC midnight, which is fine for a demo.
  const firstDay = Math.ceil(sinceMs / DAY_MS) * DAY_MS;
  for (let day = firstDay; day < untilMs; day += DAY_MS) {
    if (r() < 0.2) continue; // about one day in five off
    const sessionsToday = 1 + Math.floor(r() * 4);
    for (let s = 0; s < sessionsToday; s++) {
      const session = `demo-${day}-${s}`;
      const project = pick(PROJECTS);
      // Start between 08:00 and 02:00 (next day) so some sessions are late-night.
      let ts = day + (8 + r() * 18) * HOUR;
      const promptCount = 3 + Math.floor(r() * 25);
      for (let p = 0; p < promptCount; p++) {
        const roll = r();
        const counters: Counters = roll < 0.1 ? { continue: 1 } : roll < 0.16 ? { yes: 1 } : roll < 0.22 ? { please: 1 } : {};
        const chars = 10 + Math.floor(r() ** 3 * 600); // cubed: mostly short prompts, a long tail
        events.push({ kind: 'prompt', ts, session, project, chars, words: Math.max(1, Math.round(chars / 5)), counters });
        const turns = 1 + Math.floor(r() * 6);
        for (let t = 0; t < turns; t++) {
          ts += 2_000 + r() * 40_000;
          const sidechain = r() < 0.3;
          events.push({
            kind: 'usage', ts, session, project, sidechain, id: `demo-msg-${messageNo++}`, model: pick(MODELS),
            input: Math.floor(r() * 300), output: 50 + Math.floor(r() * 1500),
            cacheWrite5m: Math.floor(r() * 8000), cacheWrite1h: 0, cacheRead: 20_000 + Math.floor(r() * 150_000),
          });
          const name = pick(TOOLS);
          const isEdit = name === 'Edit' || name === 'Write';
          events.push({
            kind: 'tool', ts, session, project, sidechain, name,
            ...(name === 'mcp' ? { mcpServer: pick(['github', 'linear']) } : {}),
            ...(isEdit ? { fileExt: pick(EXTENSIONS), fileKey: `f${Math.floor(r() * 200)}`, linesAdded: Math.floor(r() * 40), linesRemoved: Math.floor(r() * 10) } : {}),
          });
          events.push({ kind: 'toolResult', ts: ts + 500, session, isError: r() < 0.03 });
          if (r() < 0.02) events.push({ kind: 'phrase', ts, session, counters: { absolutelyRight: 1 } });
        }
        if (r() < 0.01) events.push({ kind: 'apiError', ts, session, status: 429 });
        if (r() < 0.02) events.push({ kind: 'phrase', ts, session, counters: { interrupt: 1 } });
        ts += 30_000 + r() * 240_000; // think time between prompts, mostly under the 5 min idle cut
      }
    }
  }
  return events.filter((e) => e.ts >= sinceMs && e.ts < untilMs);
}
```

- [ ] **Step 4: Run the test to see it pass**

Run: `npx vitest run test/demo.test.ts`
Expected: PASS (4 tests green).

- [ ] **Step 5: Lint and commit**

```bash
npm run format && npm run lint && npm run typecheck
git add src/demo.ts test/demo.test.ts
git commit -m "Feat: Add seeded demo event generator"
```

---

### Task 11: Render core (fonts, element helper, theme, SVG/PNG)

Starting point: `docs/research/poc/render-satori.mjs` (satori -> resvg-js, the `h()` helper, PoC style rules) and `docs/research/poc/render-wasm.mjs` (WASM init). This task turns them into three small modules.

**Files:**
- Create: `fonts/JetBrainsMono-400.woff`, `fonts/JetBrainsMono-700.woff`, `fonts/SpaceGrotesk-700.woff`, `fonts/LICENSE-JetBrainsMono.txt`, `fonts/LICENSE-SpaceGrotesk.txt`
- Create: `src/render/h.ts`, `src/render/theme.ts`, `src/render/png.ts`
- Create: `test/helpers/png.ts`
- Test: `test/render-core.test.ts`

**Interfaces:**
- Consumes: nothing from earlier tasks except the conventions of Task 1.
- Produces:
```ts
// src/render/h.ts
export type Style = Record<string, string | number>;
export type SatoriChild = SatoriNode | string;
export interface SatoriNode { type: string; props: { style?: Style; children?: SatoriChild[]; [key: string]: unknown } }
export function h(type: string, style: Style, ...children: (SatoriChild | SatoriChild[])[]): SatoriNode;
export function svgPolygon(width: number, height: number, points: string, fill: string): SatoriNode;
// src/render/theme.ts
export const SIZE: { full: { width: 1080; height: 1920 }; compact: { width: 1080; height: 1350 }; activity: { width: 1080; height: 1350 } };
export const COLORS: { bgTop; bgBottom; accentFrom; accentTo; stamp; paper; ink; inkMuted; textOnDark; mutedOnDark; glass; glassBorder: string };
export const FONTS: { mono: 'JetBrains Mono'; display: 'Space Grotesk' };
export const BACKGROUND: string; export const HERO_GRADIENT: string; export const SHADOW: string;
export const BAR_GRADIENT: string; export const PEAK_GRADIENT: string;
export const HEAT_COLORS: string[];   // index = heat level 0..4
export const RECEIPT: { paperWidth: 800; paddingX: 64; fontSize: 26; lineHeightPx: 30; colPx: 15.6; zigzagHeight: 16 };
// src/render/png.ts
export function fontsDir(): string;
export function loadFonts(): { name: string; data: Buffer; weight: 400 | 700; style: 'normal' }[];
export function renderSvg(tree: SatoriNode, width: number, height: number): Promise<string>;
export interface PngResult { png: Uint8Array | null; warning?: string }
export function svgToPng(svg: string, opts?: { forceWasm?: boolean }): Promise<PngResult>;
// test/helpers/png.ts
export function pngInfo(png: Uint8Array): { isPng: boolean; width: number; height: number; bytes: number };
```

- [ ] **Step 1: Copy the fonts and their OFL licenses**

Run:
```bash
cd /home/alessio/Documents/HackClub/AgentWrapped_AI
mkdir -p fonts
cp node_modules/@fontsource/jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff fonts/JetBrainsMono-400.woff
cp node_modules/@fontsource/jetbrains-mono/files/jetbrains-mono-latin-700-normal.woff fonts/JetBrainsMono-700.woff
cp node_modules/@fontsource/space-grotesk/files/space-grotesk-latin-700-normal.woff fonts/SpaceGrotesk-700.woff
cp node_modules/@fontsource/jetbrains-mono/LICENSE fonts/LICENSE-JetBrainsMono.txt
cp node_modules/@fontsource/space-grotesk/LICENSE fonts/LICENSE-SpaceGrotesk.txt
ls -l fonts && grep -c "Open Font License" fonts/LICENSE-*.txt
```
Expected: three `.woff` files of roughly 20-40 KB each; `grep` prints `fonts/LICENSE-JetBrainsMono.txt:2` and `fonts/LICENSE-SpaceGrotesk.txt:2`. WOFF, not WOFF2: satori cannot read WOFF2 (research 03).

- [ ] **Step 2: Write `test/helpers/png.ts` and the failing test `test/render-core.test.ts`**

`test/helpers/png.ts`:
```ts
/** Reads the PNG signature and the IHDR width/height (bytes 16-23). No pixel comparison: antialiasing differs across OSes. */
export function pngInfo(png: Uint8Array): { isPng: boolean; width: number; height: number; bytes: number } {
  const b = Buffer.from(png);
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return { isPng: b.subarray(0, 8).equals(signature), width: b.readUInt32BE(16), height: b.readUInt32BE(20), bytes: b.length };
}
```

`test/render-core.test.ts`:
```ts
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { h, svgPolygon } from '../src/render/h';
import { fontsDir, loadFonts, renderSvg, svgToPng } from '../src/render/png';
import { FONTS } from '../src/render/theme';
import { pngInfo } from './helpers/png';

const tree = h(
  'div',
  { width: 200, height: 100, boxSizing: 'border-box', padding: 10, backgroundColor: '#0D0B1A', color: '#FFFFFF', fontFamily: FONTS.mono, fontSize: 20, flexDirection: 'column' },
  'Hello 123',
  svgPolygon(100, 10, '0,10 50,0 100,10', '#F4F1E8'),
);

describe('render core', () => {
  it('finds and loads the three bundled fonts', () => {
    expect(existsSync(join(fontsDir(), 'JetBrainsMono-400.woff'))).toBe(true);
    const fonts = loadFonts();
    expect(fonts.map((f) => `${f.name} ${f.weight}`)).toEqual(['JetBrains Mono 400', 'JetBrains Mono 700', 'Space Grotesk 700']);
    for (const f of fonts) expect(f.data.length).toBeGreaterThan(10_000);
  });

  it('renders an element tree to SVG with text converted to paths', async () => {
    const svg = await renderSvg(tree, 200, 100);
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg).toContain('width="200"');
    expect(svg).not.toContain('<text');
  });

  it('rasterizes with the native binding', async () => {
    const { png, warning } = await svgToPng(await renderSvg(tree, 200, 100));
    expect(warning).toBeUndefined();
    expect(pngInfo(png as Uint8Array)).toMatchObject({ isPng: true, width: 200, height: 100 });
  });

  it('falls back to WASM with the same output size', async () => {
    const { png, warning } = await svgToPng(await renderSvg(tree, 200, 100), { forceWasm: true });
    expect(warning).toBeUndefined();
    expect(pngInfo(png as Uint8Array)).toMatchObject({ isPng: true, width: 200, height: 100 });
  });

  it('never tries to download glyphs missing from the fonts (emoji, CJK)', async () => {
    const svg = await renderSvg(h('div', { width: 100, height: 40, fontFamily: FONTS.mono }, 'x 🦀 漢'), 100, 40);
    expect(svg.startsWith('<svg')).toBe(true);
  });
});
```

- [ ] **Step 3: Run the test to see it fail**

Run: `npx vitest run test/render-core.test.ts`
Expected: FAIL with `Failed to resolve import "../src/render/h"`.

- [ ] **Step 4: Write `src/render/h.ts` and `src/render/theme.ts`**

`src/render/h.ts`:
```ts
/**
 * What: h(), a tiny helper that builds the element objects satori understands, plus an inline SVG polygon.
 * Why: satori takes React-like objects { type, props }; we build them by hand so
 * there is no JSX and no React. Every element gets display:flex because satori
 * supports flexbox only (research 03).
 */

export type Style = Record<string, string | number>;
export type SatoriChild = SatoriNode | string;
export interface SatoriNode { type: string; props: { style?: Style; children?: SatoriChild[]; [key: string]: unknown } }

export function h(type: string, style: Style, ...children: (SatoriChild | SatoriChild[])[]): SatoriNode {
  return { type, props: { style: { display: 'flex', ...style }, children: children.flat() } };
}

/** An inline <svg> with one polygon (used for the receipt's zig-zag edges). */
export function svgPolygon(width: number, height: number, points: string, fill: string): SatoriNode {
  return { type: 'svg', props: { width, height, viewBox: `0 0 ${width} ${height}`, children: [{ type: 'polygon', props: { points, fill } }] } };
}
```

`src/render/theme.ts`:
```ts
/**
 * What: colors, sizes and font names for every card.
 * Why: one place to restyle the images. Values are copied from spec §8.2; the
 * receipt width math (40 columns of a 0.6 em monospace) is spelled out below.
 */

export const SIZE = {
  full: { width: 1080, height: 1920 }, // Stories / X
  compact: { width: 1080, height: 1350 }, // feed 4:5, README hero
  activity: { width: 1080, height: 1350 },
} as const;

export const COLORS = {
  bgTop: '#0D0B1A',
  bgBottom: '#2E1054',
  accentFrom: '#F0ABFC',
  accentTo: '#67E8F9',
  stamp: '#E11D48',
  paper: '#F4F1E8',
  ink: '#17161A',
  inkMuted: '#6B6872',
  textOnDark: '#FFFFFF',
  mutedOnDark: '#A1A1C4',
  glass: 'rgba(255,255,255,0.07)',
  glassBorder: 'rgba(255,255,255,0.12)',
};

export const FONTS = { mono: 'JetBrains Mono', display: 'Space Grotesk' } as const;

export const BACKGROUND = `linear-gradient(180deg, ${COLORS.bgTop} 0%, ${COLORS.bgBottom} 100%)`;
export const HERO_GRADIENT = `linear-gradient(90deg, ${COLORS.accentFrom}, ${COLORS.accentTo})`;
// Blur <= 24 px: larger blurs make resvg 6-7x slower (research 03, ~2.5 s per image).
export const SHADOW = '0 12px 24px rgba(0,0,0,0.45)';
export const BAR_GRADIENT = 'linear-gradient(180deg, #7C6BD6, #4C3A9E)';
export const PEAK_GRADIENT = `linear-gradient(180deg, ${COLORS.accentFrom}, #8B5CF6)`;
// Heatmap levels 0 (no activity) to 4 (busiest), violet to cyan like the hero gradient.
export const HEAT_COLORS = ['rgba(255,255,255,0.06)', '#4C1D95', '#7C3AED', '#A78BFA', '#67E8F9'];

// JetBrains Mono glyphs are 0.6 em wide: 26 px * 0.6 = 15.6 px per column,
// 40 columns = 624 px, which fits the 800 px paper minus 2 x 64 px padding (672 px).
export const RECEIPT = { paperWidth: 800, paddingX: 64, fontSize: 26, lineHeightPx: 30, colPx: 15.6, zigzagHeight: 16 } as const;
```

- [ ] **Step 5: Write `src/render/png.ts`**

```ts
/**
 * What: fonts, SVG and PNG rendering. satori turns our element tree into an SVG
 * (text becomes paths), resvg turns the SVG into a PNG.
 * Why: no browser and no network (spec §4). The native resvg binding can be missing
 * (npm --omit=optional, unusual platforms), so we fall back to the WASM build.
 */
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import satori from 'satori';
import type { SatoriNode } from './h';
import { FONTS } from './theme';

const FONT_FILES = [
  { file: 'JetBrainsMono-400.woff', name: FONTS.mono, weight: 400 },
  { file: 'JetBrainsMono-700.woff', name: FONTS.mono, weight: 700 },
  { file: 'SpaceGrotesk-700.woff', name: FONTS.display, weight: 700 },
] as const;

export function fontsDir(): string {
  // The bundled CLI is dist/cli.mjs (fonts at ../fonts); in tests this file is src/render/png.ts (../../fonts).
  for (const rel of ['../fonts/', '../../fonts/']) {
    const dir = fileURLToPath(new URL(rel, import.meta.url));
    if (existsSync(join(dir, FONT_FILES[0].file))) return dir;
  }
  throw new Error('Cannot find the fonts/ folder next to the program.');
}

type Font = { name: string; data: Buffer; weight: 400 | 700; style: 'normal' };
let fontCache: Font[] | null = null;

export function loadFonts(): Font[] {
  if (!fontCache) {
    const dir = fontsDir();
    fontCache = FONT_FILES.map((f) => ({ name: f.name, data: readFileSync(join(dir, f.file)), weight: f.weight, style: 'normal' as const }));
  }
  return fontCache;
}

export async function renderSvg(tree: SatoriNode, width: number, height: number): Promise<string> {
  return satori(tree as unknown as Parameters<typeof satori>[0], {
    width,
    height,
    fonts: loadFonts(),
    // satori calls this for glyphs missing from our fonts (emoji, CJK). Returning
    // nothing guarantees it never tries to download a font: we stay offline.
    loadAdditionalAsset: async () => [],
  });
}

export interface PngResult { png: Uint8Array | null; warning?: string }

let wasmReady = false;

export async function svgToPng(svg: string, opts: { forceWasm?: boolean } = {}): Promise<PngResult> {
  if (!opts.forceWasm) {
    try {
      const { Resvg } = await import('@resvg/resvg-js');
      // loadSystemFonts false: text is already paths, and system fonts would make output machine-dependent.
      return { png: new Resvg(svg, { fitTo: { mode: 'original' }, font: { loadSystemFonts: false } }).render().asPng() };
    } catch {
      // Native binding missing or failed: try the WASM build below.
    }
  }
  try {
    const wasm = await import('@resvg/resvg-wasm');
    if (!wasmReady) {
      const require = createRequire(import.meta.url);
      await wasm.initWasm(readFileSync(require.resolve('@resvg/resvg-wasm/index_bg.wasm')));
      wasmReady = true;
    }
    const png = new wasm.Resvg(svg, { fitTo: { mode: 'original' } }).render().asPng();
    return { png, warning: opts.forceWasm ? undefined : 'Native PNG renderer unavailable; used the slower WASM fallback.' };
  } catch (err) {
    return { png: null, warning: `PNG rendering failed (${(err as Error).message}); SVG and HTML files were still written.` };
  }
}
```

- [ ] **Step 6: Run the test to see it pass**

Run: `npx vitest run test/render-core.test.ts`
Expected: PASS (5 tests green). The WASM test takes about 1-2 s.

- [ ] **Step 7: Lint and commit**

```bash
npm run format && npm run lint && npm run typecheck
git add fonts/JetBrainsMono-400.woff fonts/JetBrainsMono-700.woff fonts/SpaceGrotesk-700.woff fonts/LICENSE-JetBrainsMono.txt fonts/LICENSE-SpaceGrotesk.txt src/render/h.ts src/render/theme.ts src/render/png.ts test/helpers/png.ts test/render-core.test.ts
git commit -m "Feat: Add satori and resvg rendering core with WASM fallback"
```

---

### Task 12: Receipt (text lines + card)

**Files:**
- Create: `src/render/receipt.ts`
- Test: `test/receipt.test.ts`

**Interfaces:**
- Consumes: `APP_NAME`, `APP_TAGLINE`, `DISCLAIMER`, `RECEIPT_COLS` (Task 1); `formatCount`, `formatDuration`, `formatPct`, `formatRatio`, `formatUsd`, `truncate` (Task 6); `h`, `svgPolygon`, `SatoriNode`, theme constants, `renderSvg`, `svgToPng` (Task 11); `sampleWrapped`, `zeroWrapped` (Task 1); `pngInfo` (Task 11).
- Produces:
```ts
export interface ReceiptOptions { compact: boolean }
export const MAX_FULL_LINES: number;                      // 46: what fits in 1920 px
export const RULE: string; export const DOUBLE_RULE: string;
export function center(s: string): string;
export function row(label: string, value: string): string;   // always <= 40 columns
export function orderHash(w: Wrapped): string;               // sha1 hex of JSON.stringify(w)
export function orderNumber(hash: string): string;           // 'A94F-3C21'
export function barcodeLine(hash: string): string;           // 40 chars of '|' and ' '
export function zigzagPoints(width: number, height: number, flip: boolean): string;
export function receiptLines(w: Wrapped, opts: ReceiptOptions): string[];
export function receiptCard(w: Wrapped, opts: ReceiptOptions): SatoriNode;
```

- [ ] **Step 1: Write the failing test `test/receipt.test.ts`**

```ts
import { describe, expect, it } from 'vitest';
import { APP_NAME } from '../src/constants';
import { renderSvg, svgToPng } from '../src/render/png';
import { MAX_FULL_LINES, barcodeLine, center, orderHash, orderNumber, receiptCard, receiptLines, row } from '../src/render/receipt';
import { SIZE } from '../src/render/theme';
import type { Wrapped } from '../src/types';
import { pngInfo } from './helpers/png';
import { sampleWrapped, zeroWrapped } from './helpers/sample-wrapped';

function withPlan(): Wrapped {
  const w = sampleWrapped();
  w.cost.planUsd = 200;
  w.cost.vsPlan = 1552 / 200;
  w.cost.unpricedTokens = 123_456;
  return w;
}
const text = (w: Wrapped, compact = false) => receiptLines(w, { compact }).join('\n');

async function png(w: Wrapped, compact: boolean) {
  const size = compact ? SIZE.compact : SIZE.full;
  const { png } = await svgToPng(await renderSvg(receiptCard(w, { compact }), size.width, size.height));
  return pngInfo(png as Uint8Array);
}

describe('receipt lines', () => {
  it('row fills with dots and keeps 40 columns', () => {
    const r = row('Sessions', '118');
    expect(r).toHaveLength(40);
    expect(r.startsWith('Sessions .')).toBe(true);
    expect(r.endsWith(' 118')).toBe(true);
  });

  it('center pads to the middle', () => {
    expect(center('ab')).toBe(`${' '.repeat(19)}ab`);
  });

  it('keeps every line within 40 columns', () => {
    for (const w of [sampleWrapped(), zeroWrapped(), withPlan()]) {
      for (const compact of [false, true]) {
        for (const line of receiptLines(w, { compact })) expect(line.length).toBeLessThanOrEqual(40);
      }
    }
  });

  it('keeps every line within 40 columns even with a 300-char project name', () => {
    const w = sampleWrapped();
    w.projects.top = [{ name: 'x'.repeat(300), activeMs: 1 }];
    const lines = receiptLines(w, { compact: false });
    expect(lines.some((l) => l.startsWith('Top project'))).toBe(true);
    for (const line of lines) expect(line.length).toBeLessThanOrEqual(40);
  });

  it('prints the spec rows for a real month', () => {
    const t = text(sampleWrapped());
    for (const s of [
      APP_NAME.toUpperCase().split('').join(' '), 'CASHIER', 'NIGHT OWL', '70h 36m', '11.7M', '2.97B', '$1,552.00',
      '"continue"', '"you\'re absolutely right"', 'API-equivalent estimate, not a bill', 'prices as of 2026-10-11 (approx.)',
      `npx ${APP_NAME}`, 'Not affiliated with Anthropic.',
    ]) expect(t).toContain(s);
  });

  it('prints the plan and unpriced lines only when present', () => {
    expect(text(sampleWrapped())).not.toContain('YOUR PLAN');
    const t = text(withPlan());
    expect(t).toContain('YOUR PLAN');
    expect(t).toContain('7.8x');
    expect(t).toContain('+ 123k tokens unpriced');
  });

  it('omits zero rows except sessions and active time', () => {
    const t = text(zeroWrapped());
    expect(t).toContain('Sessions');
    expect(t).toContain('Active time');
    expect(t).not.toContain('Output tokens');
    expect(t).not.toContain('Tool calls');
    expect(t).not.toContain('"continue"');
  });

  it('marks demo data', () => {
    const w = sampleWrapped();
    w.app.demo = true;
    expect(text(w)).toContain('DEMO DATA');
    expect(text(w)).not.toContain('NIGHT OWL');
  });

  it('compact keeps the main rows and only the funniest counter', () => {
    const t = text(sampleWrapped(), true);
    expect(t).toContain('"continue"'); // 87 > 41
    expect(t).not.toContain('absolutely right');
    expect(t).not.toContain('ORDER NO');
    expect(t).not.toContain('Cache reads');
    expect(t).toContain('prices as of');
  });

  it('order number and barcode are deterministic decorations', () => {
    const hash = orderHash(sampleWrapped());
    expect(hash).toBe(orderHash(sampleWrapped()));
    expect(orderNumber(hash)).toMatch(/^[0-9A-F]{4}-[0-9A-F]{4}$/);
    expect(barcodeLine(hash)).toMatch(/^[| ]{40}$/);
  });

  it('fits the full receipt in the 1920 px card', () => {
    const w = withPlan();
    w.projects.top = [{ name: 'p', activeMs: 1 }];
    expect(receiptLines(w, { compact: false }).length).toBeLessThanOrEqual(MAX_FULL_LINES);
  });
});

describe('receipt card', () => {
  it('renders full and compact PNGs at the right size', async () => {
    const full = await png(withPlan(), false);
    expect(full).toMatchObject({ isPng: true, width: 1080, height: 1920 });
    expect(full.bytes).toBeGreaterThan(50_000);
    expect(await png(sampleWrapped(), true)).toMatchObject({ isPng: true, width: 1080, height: 1350 });
  });

  it('zero month has no NaN and renders', async () => {
    expect(text(zeroWrapped())).not.toMatch(/NaN|Infinity|undefined/);
    expect(await png(zeroWrapped(), false)).toMatchObject({ isPng: true, width: 1080, height: 1920 });
  });

  it('renders the demo stamp', async () => {
    const w = sampleWrapped();
    w.app.demo = true;
    expect(await png(w, true)).toMatchObject({ isPng: true, width: 1080, height: 1350 });
  });
});
```

- [ ] **Step 2: Run the test to see it fail**

Run: `npx vitest run test/receipt.test.ts`
Expected: FAIL with `Failed to resolve import "../src/render/receipt"`.

- [ ] **Step 3: Write `src/render/receipt.ts`**

```ts
/**
 * What: the receipt. receiptLines() builds the text as fixed 40-column strings;
 * receiptCard() draws those lines on a paper strip with satori.
 * Why: a thermal receipt is just rows of monospace text, so the content is a
 * plain string[] that can be unit-tested without rendering (spec §5.1, §8.3).
 */
import { createHash } from 'node:crypto';
import { APP_NAME, APP_TAGLINE, DISCLAIMER, RECEIPT_COLS } from '../constants';
import { formatCount, formatDuration, formatPct, formatRatio, formatUsd, truncate } from '../format';
import type { Wrapped } from '../types';
import { type SatoriNode, h, svgPolygon } from './h';
import { BACKGROUND, COLORS, FONTS, HERO_GRADIENT, RECEIPT, SHADOW, SIZE } from './theme';

export interface ReceiptOptions { compact: boolean }

const W = RECEIPT_COLS;
// Measured: 46 lines of 30 px + paper padding + hero + footer still fit in 1920 px (checked by test and by eye).
export const MAX_FULL_LINES = 46;
export const RULE = '-'.repeat(W);
export const DOUBLE_RULE = '='.repeat(W);

export function center(s: string): string {
  const t = truncate(s, W);
  return ' '.repeat(Math.floor((W - t.length) / 2)) + t;
}

/** "Label ........ value": label left, value right, dots between, never wider than 40 columns. */
export function row(label: string, value: string): string {
  const v = truncate(value, W - 6);
  const l = truncate(label, W - v.length - 2);
  const dots = Math.max(W - l.length - v.length - 2, 0);
  return `${l} ${'.'.repeat(dots)} ${v}`;
}

/** Decorative and reproducible: same data, same order number and barcode (spec §8.3). */
export function orderHash(w: Wrapped): string {
  return createHash('sha1').update(JSON.stringify(w)).digest('hex');
}

export function orderNumber(hash: string): string {
  const s = hash.slice(0, 8).toUpperCase();
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}

export function barcodeLine(hash: string): string {
  let out = '';
  for (let i = 0; i < W; i++) out += Number.parseInt(hash[i % hash.length], 16) % 3 === 0 ? ' ' : '|';
  return out;
}

const spaced = (s: string) => s.toUpperCase().split('').join(' ');
const toolLabel = (name: string) => (name === 'mcp' ? 'MCP' : name);

export function receiptLines(w: Wrapped, opts: ReceiptOptions): string[] {
  const hash = orderHash(w);
  const lines: string[] = [];
  const add = (...more: string[]) => lines.push(...more);
  const { counters } = w;

  add(center(spaced(APP_NAME)), center(APP_TAGLINE), RULE);
  add(row('PERIOD', w.period.label));
  if (!opts.compact) add(row('ORDER NO', orderNumber(hash)));
  add(row('CASHIER', w.app.demo ? 'DEMO DATA' : w.persona.title.toUpperCase()), RULE);

  // Items. '~' marks APPROXIMATE statistics (spec §7). Zero rows are skipped, except the first two.
  add(row('~ Active time', formatDuration(w.activeMs)));
  add(row('Sessions', String(w.sessions.count)));
  if (!opts.compact && w.sessions.longest) add(row('  longest session', formatDuration(w.sessions.longest.activeMs)));
  if (w.prompts.count > 0) add(row('Prompts you typed', formatCount(w.prompts.count)));
  if (!opts.compact && w.prompts.count > 0) add(row('  median length', `${Math.round(w.prompts.medianChars)} chars`));
  if (w.tokens.output > 0) add(row('Output tokens', formatCount(w.tokens.output)));
  if (!opts.compact) {
    if (w.tokens.input > 0) add(row('Input tokens', formatCount(w.tokens.input)));
    if (w.tokens.cacheWrite > 0) add(row('Cache writes', formatCount(w.tokens.cacheWrite)));
    // Cache reads are shown apart: in the billions, they would make any total look absurd (stat 3).
    if (w.tokens.cacheRead > 0) add(row('Cache reads (reused)', formatCount(w.tokens.cacheRead)));
  }
  if (w.tools.total > 0) add(row('Tool calls', formatCount(w.tools.total)));
  if (!opts.compact && w.tools.top.length > 0) add(truncate(`  top: ${w.tools.top.slice(0, 3).map((t) => toolLabel(t.name)).join(' ')}`, W));
  if (w.subagents.calls > 0) add(row('Subagent calls', formatCount(w.subagents.calls)));
  if (!opts.compact) {
    if (w.edits.linesAdded + w.edits.linesRemoved > 0) {
      add(row('~ Lines +added/-removed', `+${formatCount(w.edits.linesAdded)}/-${formatCount(w.edits.linesRemoved)}`));
    }
    const lang = w.edits.languages[0];
    if (lang) add(row('  top language', `.${lang.ext} ${formatPct(lang.share)}`));
    const project = w.projects.top?.[0];
    if (project) add(row('Top project', project.name));
    if (w.tools.mcp.calls > 0) add(row('MCP calls', `${formatCount(w.tools.mcp.calls)} on ${w.tools.mcp.servers} server(s)`));
  }

  // Habits: fixed-vocabulary counters only (stat 11).
  const habits: string[] = [];
  if (opts.compact) {
    // Compact shows only the funnier of the two big counters (spec §8.4).
    if (counters.absolutelyRight > 0 && counters.absolutelyRight >= counters.continue) habits.push(row(`"you're absolutely right"`, String(counters.absolutelyRight)));
    else if (counters.continue > 0) habits.push(row('"continue"', String(counters.continue)));
  } else {
    if (counters.continue > 0) habits.push(row('"continue"', String(counters.continue)));
    if (counters.absolutelyRight > 0) habits.push(row(`"you're absolutely right"`, String(counters.absolutelyRight)));
    if (counters.please > 0) habits.push(row('"please"', String(counters.please)));
    if (counters.thanks > 0) habits.push(row('"thanks"', String(counters.thanks)));
    if (counters.interrupt > 0) habits.push(row('Interruptions', String(counters.interrupt)));
    if (w.apiErrors.rateLimits > 0) habits.push(row('Rate limits hit', String(w.apiErrors.rateLimits)));
  }
  if (habits.length > 0) add(RULE, ...habits);
  add(RULE);

  // Money (stat 4): always labelled as an estimate.
  if (!opts.compact) {
    const mix = w.models.filter((m) => m.share >= 0.01).map((m) => `${m.family} ${formatPct(m.share)}`).join(' ');
    if (mix) add(truncate(`MODELS ${mix}`, W));
    add(row('~ API-EQUIV. VALUE', formatUsd(w.cost.totalUsd)));
    if (w.cost.unpricedTokens > 0) add(truncate(`+ ${formatCount(w.cost.unpricedTokens)} tokens unpriced`, W));
    if (w.cost.planUsd !== null && w.cost.vsPlan !== null) {
      add(row('YOUR PLAN', formatUsd(w.cost.planUsd)), row('VALUE / PLAN', formatRatio(w.cost.vsPlan)));
    }
  }
  const total = formatUsd(w.cost.totalUsd);
  add(DOUBLE_RULE, `TOTAL${total.padStart(W - 5)}`, DOUBLE_RULE);
  add(barcodeLine(hash), center('THANK YOU, COME AGAIN'), center(`npx ${APP_NAME}`));
  add(center('API-equivalent estimate, not a bill'), center(`prices as of ${w.cost.priceTableDate} (approx.)`));
  add(center('100% offline.'), center(DISCLAIMER));
  return lines;
}

/** Zig-zag edge of torn receipt paper; flip=true for the bottom edge. */
export function zigzagPoints(width: number, height: number, flip: boolean): string {
  const half = 10; // teeth are 20 px wide
  const points: string[] = [];
  for (let x = 0; x <= width; x += half) {
    const tip = (x / half) % 2 === 1;
    const y = flip ? (tip ? height : 0) : tip ? 0 : height;
    points.push(`${x},${y}`);
  }
  // Close the shape along the straight side that touches the paper.
  points.push(flip ? `${width},0` : `${width},${height}`, flip ? '0,0' : `0,${height}`);
  return points.join(' ');
}

function barcode(line: string, hash: string): SatoriNode {
  const bars = line.split('').map((ch, i) =>
    h(
      'div',
      { width: RECEIPT.colPx, height: 64, justifyContent: 'center' },
      // Bar width 3-12 px from the hash: decoration only, stays inside its 15.6 px column.
      ch === '|' ? [h('div', { width: 3 + (Number.parseInt(hash[(i * 7) % hash.length], 16) % 4) * 3, height: 64, backgroundColor: COLORS.ink })] : [],
    ),
  );
  return h('div', { marginTop: 12, marginBottom: 12 }, ...bars);
}

function renderLine(line: string, index: number, hash: string): SatoriNode {
  if (/^[| ]+$/.test(line) && line.includes('|')) return barcode(line, hash);
  if (line.startsWith('TOTAL')) {
    return h(
      'div',
      { justifyContent: 'space-between', fontFamily: FONTS.display, fontWeight: 700, fontSize: 44, lineHeight: 1.3, color: COLORS.stamp },
      'TOTAL',
      line.slice(5).trim(),
    );
  }
  return h('div', { height: RECEIPT.lineHeightPx, fontSize: RECEIPT.fontSize, whiteSpace: 'pre', fontWeight: index === 0 ? 700 : 400 }, line);
}

function hero(w: Wrapped): SatoriNode {
  const hours = w.activeMs / 3_600_000;
  const value = hours >= 10 ? String(Math.round(hours)) : hours.toFixed(1);
  return h(
    'div',
    { flexDirection: 'column', alignItems: 'center' },
    h('div', { fontFamily: FONTS.display, fontWeight: 700, fontSize: 40, color: COLORS.textOnDark }, 'Your agent clocked'),
    h(
      'div',
      {
        fontFamily: FONTS.display, fontWeight: 700, fontSize: 120, lineHeight: 1,
        color: COLORS.accentFrom, backgroundImage: HERO_GRADIENT, backgroundClip: 'text', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent',
      },
      `${value} hours`,
    ),
  );
}

function footer(): SatoriNode {
  // The name is always on the image: the most reliable free distribution (research 02 §5.4).
  return h(
    'div',
    { width: '100%', justifyContent: 'space-between', alignItems: 'center', fontSize: 28, color: COLORS.mutedOnDark },
    h('div', { fontFamily: FONTS.display, fontWeight: 700, fontSize: 40, color: COLORS.textOnDark }, APP_NAME),
    h('div', { fontFamily: FONTS.mono }, `npx ${APP_NAME}`),
  );
}

function demoStamp(): SatoriNode {
  // Fake data must never pass for real data (spec §8.3).
  return h(
    'div',
    {
      position: 'absolute', top: 700, left: 300, padding: '8px 40px', border: `8px solid ${COLORS.stamp}`, borderRadius: 16,
      color: COLORS.stamp, fontFamily: FONTS.display, fontWeight: 700, fontSize: 140, opacity: 0.7, transform: 'rotate(-18deg)',
    },
    'DEMO',
  );
}

export function receiptCard(w: Wrapped, opts: ReceiptOptions): SatoriNode {
  const size = opts.compact ? SIZE.compact : SIZE.full;
  const hash = orderHash(w);
  const lines = receiptLines(w, opts);
  const edge = (flip: boolean) => svgPolygon(RECEIPT.paperWidth, RECEIPT.zigzagHeight, zigzagPoints(RECEIPT.paperWidth, RECEIPT.zigzagHeight, flip), COLORS.paper);
  const paper = h(
    'div',
    { flexDirection: 'column', width: RECEIPT.paperWidth },
    edge(false),
    h(
      'div',
      {
        flexDirection: 'column', width: RECEIPT.paperWidth, boxSizing: 'border-box', padding: `16px ${RECEIPT.paddingX}px`,
        backgroundColor: COLORS.paper, color: COLORS.ink, fontFamily: FONTS.mono, boxShadow: SHADOW,
      },
      lines.map((line, i) => renderLine(line, i, hash)),
    ),
    edge(true),
  );
  return h(
    'div',
    {
      width: size.width, height: size.height, boxSizing: 'border-box', padding: '40px 48px', position: 'relative',
      flexDirection: 'column', alignItems: 'center', justifyContent: opts.compact ? 'space-around' : 'space-between',
      backgroundImage: BACKGROUND, fontFamily: FONTS.mono,
    },
    opts.compact ? [] : [hero(w)],
    paper,
    footer(),
    w.app.demo ? [demoStamp()] : [],
  );
}
```

- [ ] **Step 4: Run the test to see it pass**

Run: `npx vitest run test/receipt.test.ts`
Expected: PASS (all tests green, 0 failed).

- [ ] **Step 5: Look at the images**

Run:
```bash
cat > /tmp/br-receipt.mts <<'EOF'
import { writeFileSync } from 'node:fs';
import { renderSvg, svgToPng } from '/home/alessio/Documents/HackClub/AgentWrapped_AI/src/render/png';
import { receiptCard } from '/home/alessio/Documents/HackClub/AgentWrapped_AI/src/render/receipt';
import { sampleWrapped } from '/home/alessio/Documents/HackClub/AgentWrapped_AI/test/helpers/sample-wrapped';
const w = sampleWrapped(); w.cost.planUsd = 200; w.cost.vsPlan = 7.76;
for (const compact of [false, true]) {
  const svg = await renderSvg(receiptCard(w, { compact }), 1080, compact ? 1350 : 1920);
  writeFileSync(`/tmp/br-receipt-${compact ? 'compact' : 'full'}.png`, (await svgToPng(svg)).png!);
}
EOF
npx --yes tsx /tmp/br-receipt.mts && ls -l /tmp/br-receipt-*.png
```
Expected: two PNG files. Open both with the Read tool and check: nothing clipped at the bottom (footer visible), the 40-column text fits inside the paper, TOTAL is red and large, the barcode looks like bars, the hero gradient text is readable. If the full receipt overflows, lower `RECEIPT.lineHeightPx` to 28 in `src/render/theme.ts` (and keep `MAX_FULL_LINES` in sync), then re-run Steps 4-5. (`tsx` is fetched by npx only for this visual check; it is not a project dependency.)

- [ ] **Step 6: Lint and commit**

```bash
npm run format && npm run lint && npm run typecheck
git add src/render/receipt.ts test/receipt.test.ts
git commit -m "Feat: Add receipt lines and receipt card"
```
(If Step 5 changed `src/render/theme.ts`, add it to the same commit.)

---

### Task 13: Activity card and report.html

**Files:**
- Create: `src/render/activity.ts`, `src/render/html.ts`
- Test: `test/activity.test.ts`, `test/html.test.ts`

**Interfaces:**
- Consumes: `addDays`, `weekdayOfDate`, `WEEKDAY_NAMES` (Task 3); `formatCount`, `formatDuration`, `formatUsd` (Task 6); `h`, theme, `renderSvg`, `svgToPng` (Task 11); `APP_NAME`, `APP_TAGLINE`, `DISCLAIMER`, `REPO_URL` (Task 1); samples (Task 1); `pngInfo` (Task 11).
- Produces:
```ts
// src/render/activity.ts
export interface HeatCell { date: string | null; level: number }     // date null = outside the period
export const MAX_WEEKS: number;                                       // 26
export function heatmapRows(startDay: string, endDay: string, dayMs: Record<string, number>): HeatCell[][];
export function activityCard(w: Wrapped): SatoriNode;
// src/render/html.ts
export interface SvgCard { name: string; svg: string; width: number; height: number }
export function escapeHtml(s: string): string;
export function reportHtml(w: Wrapped, cards: SvgCard[]): string;
```

- [ ] **Step 1: Write the failing tests**

`test/activity.test.ts`:
```ts
import { describe, expect, it } from 'vitest';
import { activityCard, heatmapRows } from '../src/render/activity';
import { renderSvg, svgToPng } from '../src/render/png';
import type { Wrapped } from '../src/types';
import { pngInfo } from './helpers/png';
import { sampleWrapped, zeroWrapped } from './helpers/sample-wrapped';

const H = 3_600_000;

async function render(w: Wrapped) {
  const { png } = await svgToPng(await renderSvg(activityCard(w), 1080, 1350));
  return pngInfo(png as Uint8Array);
}

describe('heatmap rows', () => {
  it('builds Monday-first weeks that cover the period', () => {
    const rows = heatmapRows('2026-09-12', '2026-10-11', { '2026-09-12': 4 * H, '2026-10-01': H });
    expect(rows).toHaveLength(5); // weeks starting Sep 7, 14, 21, 28, Oct 5
    expect(rows[0].slice(0, 5).every((c) => c.date === null)).toBe(true); // Mon-Fri before the period
    expect(rows[0][5]).toEqual({ date: '2026-09-12', level: 4 }); // Saturday, busiest day
    expect(rows[0][6]).toEqual({ date: '2026-09-13', level: 0 });
    expect(rows[3][3]).toEqual({ date: '2026-10-01', level: 1 });
    expect(rows[4][6].date).toBe('2026-10-11');
  });

  it('handles an empty month without dividing by zero', () => {
    for (const row of heatmapRows('2026-09-12', '2026-10-11', {})) for (const c of row) expect(c.level).toBe(0);
  });
});

describe('activity card', () => {
  it('renders the sample month at 1080x1350', async () => {
    expect(await render(sampleWrapped())).toMatchObject({ isPng: true, width: 1080, height: 1350 });
  });

  it('activity card renders a zero month', async () => {
    expect(await render(zeroWrapped())).toMatchObject({ isPng: true, width: 1080, height: 1350 });
  });

  it('renders a two-year --all period (capped to the last weeks)', async () => {
    const w = sampleWrapped();
    w.period.startDay = '2024-10-01';
    expect(await render(w)).toMatchObject({ isPng: true, width: 1080, height: 1350 });
  });
});
```

`test/html.test.ts`:
```ts
import { describe, expect, it } from 'vitest';
import { escapeHtml, reportHtml } from '../src/render/html';
import { sampleWrapped } from './helpers/sample-wrapped';

const cards = ['receipt', 'receipt-compact', 'activity'].map((name) => ({ name, svg: `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" data-card="${name}"></svg>`, width: 10, height: 10 }));

describe('report.html', () => {
  it('embeds all SVGs, the numbers and the disclaimer, with no external resources', () => {
    const html = reportHtml(sampleWrapped(), cards);
    expect(html.startsWith('<!doctype html>')).toBe(true);
    for (const name of ['receipt', 'receipt-compact', 'activity']) expect(html).toContain(`data-card="${name}"`);
    expect(html).toContain('$1,552.00');
    expect(html).toContain('not a bill');
    expect(html).toContain('Not affiliated with Anthropic.');
    expect(html).not.toMatch(/<link|src="http|@import/);
  });

  it('escapes text coming from transcripts (tool names)', () => {
    const w = sampleWrapped();
    w.tools.top[0].name = '<script>alert(1)</script>';
    const html = reportHtml(w, cards);
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).not.toContain('<script>alert(1)');
    expect(escapeHtml(`a&b"c'd`)).toBe('a&amp;b&quot;c&#39;d');
  });
});
```

- [ ] **Step 2: Run the tests to see them fail**

Run: `npx vitest run test/activity.test.ts test/html.test.ts`
Expected: FAIL with `Failed to resolve import "../src/render/activity"` and `"../src/render/html"`.

- [ ] **Step 3: Write `src/render/activity.ts`**

```ts
/**
 * What: the activity card: a GitHub-style heatmap of active days, a 24-bar hour
 * histogram and the longest streak (spec §8.5).
 * Why: the receipt answers "how much"; this card answers "when". heatmapRows()
 * is pure so the calendar math is tested without rendering.
 */
import { APP_NAME } from '../constants';
import { formatDuration } from '../format';
import { WEEKDAY_NAMES, addDays, weekdayOfDate } from '../time';
import type { Wrapped } from '../types';
import { type SatoriNode, h } from './h';
import { BACKGROUND, BAR_GRADIENT, COLORS, FONTS, HEAT_COLORS, HERO_GRADIENT, PEAK_GRADIENT, SHADOW, SIZE } from './theme';

export interface HeatCell { date: string | null; level: number }

// Half a year of weeks: beyond that the cells get too small to read (--all on old data).
export const MAX_WEEKS = 26;
// Pixel budget measured against the 1350 px card: title ~105, hero ~130, two glass cards, footer.
const HEAT_HEIGHT = 260; // px available for the grid
const BAR_MAX = 140; // px of the tallest hour bar

export function heatmapRows(startDay: string, endDay: string, dayMs: Record<string, number>): HeatCell[][] {
  let max = 0;
  for (const v of Object.values(dayMs)) max = Math.max(max, v);
  const rows: HeatCell[][] = [];
  // Weeks start on Monday, like the rest of the app (weekday 0 = Monday).
  for (let week = addDays(startDay, -weekdayOfDate(startDay)); week <= endDay; week = addDays(week, 7)) {
    const row: HeatCell[] = [];
    for (let i = 0; i < 7; i++) {
      const date = addDays(week, i);
      if (date < startDay || date > endDay) {
        row.push({ date: null, level: 0 });
        continue;
      }
      const v = dayMs[date] ?? 0;
      // 4 levels relative to the busiest day; any activity is at least level 1.
      row.push({ date, level: v > 0 && max > 0 ? Math.max(1, Math.ceil((v / max) * 4)) : 0 });
    }
    rows.push(row);
  }
  return rows;
}

function glassCard(title: string, ...children: SatoriNode[]): SatoriNode {
  return h(
    'div',
    {
      flexDirection: 'column', width: '100%', boxSizing: 'border-box', padding: 40, borderRadius: 40,
      background: COLORS.glass, border: `2px solid ${COLORS.glassBorder}`, boxShadow: SHADOW,
    },
    h('div', { fontFamily: FONTS.display, fontWeight: 700, fontSize: 30, color: COLORS.textOnDark, marginBottom: 24 }, title),
    ...children,
  );
}

function heatmap(w: Wrapped): SatoriNode {
  const rows = heatmapRows(w.period.startDay, w.period.endDay, w.rhythm.dayMs).slice(-MAX_WEEKS);
  const gap = rows.length > 8 ? 4 : 10;
  const cell = Math.max(6, Math.min(64, Math.floor((HEAT_HEIGHT - (rows.length - 1) * gap) / Math.max(rows.length, 1))));
  const header = h('div', { gap, marginBottom: 8 }, WEEKDAY_NAMES.map((d) => h('div', { width: cell, justifyContent: 'center', fontSize: 18, color: COLORS.mutedOnDark }, d.slice(0, 1))));
  const grid = rows.map((row) =>
    h('div', { gap, marginBottom: gap }, row.map((c) => h('div', { width: cell, height: cell, borderRadius: Math.min(12, cell / 4), backgroundColor: c.date === null ? 'transparent' : HEAT_COLORS[c.level] }))),
  );
  return h('div', { flexDirection: 'column', alignItems: 'center', width: '100%' }, header, ...grid);
}

function hours(w: Wrapped): SatoriNode[] {
  const max = Math.max(1, ...w.rhythm.hourMs);
  const bars = w.rhythm.hourMs.map((v, hour) =>
    h('div', { width: 28, height: Math.max(4, Math.round((v / max) * BAR_MAX)), borderRadius: 6, backgroundImage: hour === w.rhythm.busiestHour && v > 0 ? PEAK_GRADIENT : BAR_GRADIENT }),
  );
  const axis = ['0', '6', '12', '18', '23'].map((label) => h('div', { fontSize: 18, color: COLORS.mutedOnDark }, label));
  const hh = String(w.rhythm.busiestHour).padStart(2, '0');
  return [
    h('div', { height: BAR_MAX, alignItems: 'flex-end', justifyContent: 'space-between', width: '100%' }, bars),
    h('div', { justifyContent: 'space-between', width: '100%', marginTop: 8 }, axis),
    h('div', { marginTop: 20, fontSize: 24, color: COLORS.mutedOnDark }, `Busiest: ${w.rhythm.busiestDay} ${hh}:00 · ${w.rhythm.lateNightSessions} sessions after midnight`),
  ];
}

export function activityCard(w: Wrapped): SatoriNode {
  const { width, height } = SIZE.activity;
  return h(
    'div',
    {
      width, height, boxSizing: 'border-box', padding: '56px 64px', flexDirection: 'column', justifyContent: 'space-between',
      backgroundImage: BACKGROUND, color: COLORS.textOnDark, fontFamily: FONTS.mono,
    },
    h(
      'div',
      { flexDirection: 'column' },
      h('div', { fontSize: 26, color: '#A78BFA', letterSpacing: 4 }, `${w.period.label}${w.app.demo ? ' · DEMO DATA' : ''}`),
      h('div', { fontFamily: FONTS.display, fontWeight: 700, fontSize: 52, marginTop: 12 }, 'Your month, by the hour'),
    ),
    h(
      'div',
      { alignItems: 'flex-end', justifyContent: 'space-between' },
      h(
        'div',
        { fontFamily: FONTS.display, fontWeight: 700, fontSize: 110, lineHeight: 1, color: COLORS.accentFrom, backgroundImage: HERO_GRADIENT, backgroundClip: 'text', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent' },
        `${w.rhythm.longestStreak}-day streak`,
      ),
    ),
    h('div', { fontSize: 26, color: COLORS.mutedOnDark }, `${w.rhythm.activeDays} active days · ${formatDuration(w.activeMs)} active (approx.)`),
    glassCard('Active days', heatmap(w)),
    glassCard('Hour of day', ...hours(w)),
    h(
      'div',
      { justifyContent: 'space-between', alignItems: 'center', fontSize: 28, color: COLORS.mutedOnDark },
      h('div', { fontFamily: FONTS.display, fontWeight: 700, fontSize: 40, color: COLORS.textOnDark }, APP_NAME),
      h('div', {}, `npx ${APP_NAME}`),
    ),
  );
}
```

- [ ] **Step 4: Write `src/render/html.ts`**

```ts
/**
 * What: report.html, a single self-contained page with the three SVG cards inline,
 * a table of every number, the disclaimer and a "Download PNG" button.
 * Why: it works even if PNG rendering failed (spec §8.1), and it loads nothing
 * from the network: no fonts, scripts or styles from outside the file.
 */
import { APP_TAGLINE, DISCLAIMER, REPO_URL } from '../constants';
import { formatCount, formatDuration, formatUsd } from '../format';
import type { Wrapped } from '../types';

export interface SvgCard { name: string; svg: string; width: number; height: number }

const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ENTITIES[c]);
}

// Turns the inline SVG into a PNG in the browser: the SVG text is already paths, so no fonts are needed.
const DOWNLOAD_SCRIPT = `
for (const button of document.querySelectorAll('button[data-name]')) {
  button.addEventListener('click', () => {
    const svg = button.closest('figure').querySelector('svg');
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = Number(button.dataset.w);
      canvas.height = Number(button.dataset.h);
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      canvas.toBlob((blob) => {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = button.dataset.name + '.png';
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      });
    };
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(svg));
  });
}`;

const STYLE = `
body { margin: 0; padding: 32px; background: #0D0B1A; color: #F4F1E8; font-family: system-ui, sans-serif; }
.cards { display: flex; flex-wrap: wrap; gap: 24px; }
figure { margin: 0; width: 360px; }
figure svg { width: 100%; height: auto; border-radius: 12px; }
button { margin-top: 8px; padding: 8px 12px; border-radius: 8px; border: 0; background: #F0ABFC; color: #17161A; cursor: pointer; }
table { margin-top: 32px; border-collapse: collapse; }
th, td { text-align: left; padding: 6px 16px 6px 0; border-bottom: 1px solid #2E1054; }
th { color: #A1A1C4; font-weight: 400; }
.note { color: #A1A1C4; max-width: 720px; }
a { color: #67E8F9; }`;

export function reportHtml(w: Wrapped, cards: SvgCard[]): string {
  const rows: [string, string][] = [
    ['Period', w.period.label],
    ['Active time (approx.)', formatDuration(w.activeMs)],
    ['Sessions', String(w.sessions.count)],
    ['Longest session (active time)', w.sessions.longest ? formatDuration(w.sessions.longest.activeMs) : '-'],
    ['Prompts you typed', `${w.prompts.count} (median ${Math.round(w.prompts.medianChars)} chars)`],
    ['Output tokens', formatCount(w.tokens.output)],
    ['Input tokens', formatCount(w.tokens.input)],
    ['Cache writes', formatCount(w.tokens.cacheWrite)],
    ['Cache reads', formatCount(w.tokens.cacheRead)],
    ['API-equivalent value (estimate, not a bill)', formatUsd(w.cost.totalUsd)],
    ['Tokens from unpriced models', formatCount(w.cost.unpricedTokens)],
    ['Prices as of (approximate)', w.cost.priceTableDate],
    ['Top tools', w.tools.top.map((t) => `${t.name} ${t.calls}`).join(', ') || '-'],
    ['Subagent calls', String(w.subagents.calls)],
    ['Lines added / removed (approx.)', `+${formatCount(w.edits.linesAdded)} / -${formatCount(w.edits.linesRemoved)}`],
    ['Longest streak', `${w.rhythm.longestStreak} days`],
    ['Persona', `${w.persona.title}: ${w.persona.reason}`],
  ];
  const figures = cards
    .map((c) => `<figure><div>${c.svg}</div><figcaption><button type="button" data-name="${escapeHtml(c.name)}" data-w="${c.width}" data-h="${c.height}">Download ${escapeHtml(c.name)}.png</button></figcaption></figure>`)
    .join('\n');
  const table = rows.map(([k, v]) => `<tr><th>${escapeHtml(k)}</th><td>${escapeHtml(v)}</td></tr>`).join('\n');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(w.app.name)} · ${escapeHtml(w.period.label)}</title>
<style>${STYLE}</style>
</head>
<body>
<h1>${escapeHtml(w.app.name)}</h1>
<p>${escapeHtml(APP_TAGLINE)} · ${escapeHtml(w.period.label)}${w.app.demo ? ' · DEMO DATA' : ''}</p>
<section class="cards">
${figures}
</section>
<table>
${table}
</table>
<p class="note">Computed locally from your Claude Code transcripts; nothing was uploaded. The value is an API-equivalent estimate with approximate prices, not a bill. ${escapeHtml(DISCLAIMER)} Source: <a href="${escapeHtml(REPO_URL)}">${escapeHtml(REPO_URL)}</a></p>
<script>${DOWNLOAD_SCRIPT}</script>
</body>
</html>
`;
}
```

- [ ] **Step 5: Run the tests to see them pass**

Run: `npx vitest run test/activity.test.ts test/html.test.ts`
Expected: PASS (all tests green, 0 failed).

- [ ] **Step 6: Look at the activity card**

Run:
```bash
cat > /tmp/br-activity.mts <<'EOF'
import { writeFileSync } from 'node:fs';
import { renderSvg, svgToPng } from '/home/alessio/Documents/HackClub/AgentWrapped_AI/src/render/png';
import { activityCard } from '/home/alessio/Documents/HackClub/AgentWrapped_AI/src/render/activity';
import { sampleWrapped } from '/home/alessio/Documents/HackClub/AgentWrapped_AI/test/helpers/sample-wrapped';
const svg = await renderSvg(activityCard(sampleWrapped()), 1080, 1350);
writeFileSync('/tmp/br-activity.png', (await svgToPng(svg)).png!);
EOF
npx --yes tsx /tmp/br-activity.mts && ls -l /tmp/br-activity.png
```
Expected: `/tmp/br-activity.png` exists. Open it with the Read tool: title, streak hero, heatmap (5 rows of 7, Monday first), 24 hour bars with one highlighted, caption and footer all visible, nothing clipped. If the bottom is clipped, reduce `HEAT_HEIGHT` to 220 and `BAR_MAX` to 120 and re-run Steps 5-6.

- [ ] **Step 7: Lint and commit**

```bash
npm run format && npm run lint && npm run typecheck
git add src/render/activity.ts src/render/html.ts test/activity.test.ts test/html.test.ts
git commit -m "Feat: Add activity card and self-contained HTML report"
```

---

### Task 14: Terminal summary

**Files:**
- Create: `src/term.ts`
- Test: `test/term.test.ts`

**Interfaces:**
- Consumes: `APP_NAME`, `VERSION` (Task 1); `formatCount`, `formatDuration`, `formatPct`, `formatRatio`, `formatUsd`, `truncate` (Task 6); samples (Task 1); `picocolors` (installed in Task 1).
- Produces:
```ts
export const BOX_WIDTH: number;                              // 60
export function stripAnsi(s: string): string;
export function visibleLength(s: string): number;
export function sparkline(values: number[]): string;         // one of ▁▂▃▄▅▆▇█ per value
export function bar(value: number, max: number, width: number): string;
export function fileLink(path: string, enabled: boolean): string;   // OSC 8 hyperlink when enabled
export function summary(w: Wrapped, written: string[], color: boolean): string;
```

- [ ] **Step 1: Write the failing test `test/term.test.ts`**

```ts
import { describe, expect, it } from 'vitest';
import { BOX_WIDTH, bar, sparkline, stripAnsi, summary, visibleLength } from '../src/term';
import type { Wrapped } from '../src/types';
import { sampleWrapped, zeroWrapped } from './helpers/sample-wrapped';

const ESC = '\u001b';
const boxLines = (out: string) => out.split('\n').filter((l) => /^[┌│└]/.test(stripAnsi(l)));

function longNames(): Wrapped {
  const w = sampleWrapped();
  w.projects.top = [{ name: 'p'.repeat(300), activeMs: 3_600_000 }];
  w.tools.mcp.names = ['m'.repeat(200)];
  w.tools.top[0].name = 'x'.repeat(100);
  w.persona.reason = 'r'.repeat(200);
  return w;
}

describe('terminal summary', () => {
  it('prints the key numbers without color', () => {
    const out = summary(sampleWrapped(), [], false);
    expect(out).not.toContain(ESC);
    for (const s of ['70h 36m', '$1,552.00', 'Night Owl', '11.7M', '2.97B', 'estimate, not a bill']) expect(out).toContain(s);
  });

  it('uses colors and file links when enabled', () => {
    const out = summary(sampleWrapped(), ['/tmp/x/receipt.png'], true);
    expect(out).toContain(`${ESC}[`);
    expect(out).toContain(`${ESC}]8;;file://`);
  });

  it('box is exactly 60 columns', () => {
    for (const w of [sampleWrapped(), zeroWrapped()]) {
      for (const color of [false, true]) {
        const lines = boxLines(summary(w, [], color));
        expect(lines.length).toBeGreaterThan(10);
        for (const l of lines) expect(visibleLength(l)).toBe(BOX_WIDTH);
      }
    }
  });

  it('box stays 60 columns with very long names', () => {
    for (const color of [false, true]) {
      for (const l of boxLines(summary(longNames(), [], color))) expect(visibleLength(l)).toBe(BOX_WIDTH);
    }
  });

  it('zero month prints without NaN', () => {
    expect(summary(zeroWrapped(), [], false)).not.toMatch(/NaN|Infinity|undefined/);
  });

  it('lists written files after the box', () => {
    const out = summary(sampleWrapped(), ['/tmp/x/receipt.png', '/tmp/x/report.html'], false);
    expect(out).toContain('/tmp/x/receipt.png');
    expect(out).toContain('/tmp/x/report.html');
  });

  it('sparkline and bar', () => {
    expect(sparkline([0, 1, 2])).toBe('▁▄█');
    expect(sparkline([0, 0])).toBe('▁▁');
    expect(bar(5, 10, 10)).toBe('█████     ');
    expect(bar(1, 0, 4)).toBe('    ');
  });
});
```

- [ ] **Step 2: Run the test to see it fail**

Run: `npx vitest run test/term.test.ts`
Expected: FAIL with `Failed to resolve import "../src/term"`.

- [ ] **Step 3: Write `src/term.ts`**

```ts
/**
 * What: the colored summary printed after a run.
 * Why: the numbers must be useful without opening the image (spec §9). The box is
 * exactly 60 columns everywhere; every value is truncated BEFORE it is colored, so
 * escape codes never get cut in half.
 */
import { pathToFileURL } from 'node:url';
import pc from 'picocolors';
import { APP_NAME, VERSION } from './constants';
import { formatCount, formatDuration, formatPct, formatRatio, formatUsd, truncate } from './format';
import type { Wrapped } from './types';

export const BOX_WIDTH = 60;
const INNER = BOX_WIDTH - 4; // "│ " + content + " │"
const LABEL = 16;
const ESC = '\u001b';
// Color codes (ESC[...m) and OSC 8 hyperlinks (ESC]8;;url ESC\).
const ANSI = new RegExp(`${ESC}\\[[0-9;]*m|${ESC}\\]8;;[^${ESC}]*${ESC}\\\\`, 'g');
const SPARK = '▁▂▃▄▅▆▇█';

export function stripAnsi(s: string): string {
  return s.replace(ANSI, '');
}

export function visibleLength(s: string): number {
  return stripAnsi(s).length;
}

export function sparkline(values: number[]): string {
  const max = Math.max(0, ...values);
  return values.map((v) => (max > 0 ? SPARK[Math.min(7, Math.floor((v / max) * 7.999))] : SPARK[0])).join('');
}

export function bar(value: number, max: number, width: number): string {
  const n = max > 0 ? Math.round((value / max) * width) : 0;
  return '█'.repeat(n) + ' '.repeat(width - n);
}

/** Clickable path in terminals that support OSC 8; plain text otherwise. */
export function fileLink(path: string, enabled: boolean): string {
  if (!enabled) return path;
  return `${ESC}]8;;${pathToFileURL(path).href}${ESC}\\${path}${ESC}]8;;${ESC}\\`;
}

function boxLine(content: string): string {
  // Safety net: if a line is still too long, drop its colors and cut it.
  const fitted = visibleLength(content) > INNER ? truncate(stripAnsi(content), INNER) : content;
  return `│ ${fitted}${' '.repeat(INNER - visibleLength(fitted))} │`;
}

export function summary(w: Wrapped, written: string[], color: boolean): string {
  const c = pc.createColors(color); // explicit on/off instead of picocolors' own TTY detection
  const plain = (s: string) => s;
  const line = (label: string, value: string, paint: (s: string) => string = plain) =>
    `${c.dim(label.padEnd(LABEL))}${paint(truncate(value, INNER - LABEL))}`;
  const lines: string[] = [];

  lines.push(c.bold(truncate(`${APP_NAME} ${VERSION} · ${w.period.label}${w.app.demo ? ' · DEMO DATA' : ''}`, INNER)));
  lines.push('');
  lines.push(line('Active time', `${formatDuration(w.activeMs)} (approx.)`, c.bold));
  const longest = w.sessions.longest ? ` · longest ${formatDuration(w.sessions.longest.activeMs)}` : '';
  lines.push(line('Sessions', `${w.sessions.count}${longest}`));
  lines.push(line('Prompts', `${formatCount(w.prompts.count)} · median ${Math.round(w.prompts.medianChars)} chars`));
  lines.push(line('Tokens', `out ${formatCount(w.tokens.output)} · in ${formatCount(w.tokens.input)}`));
  lines.push(line('', `cache write ${formatCount(w.tokens.cacheWrite)} · read ${formatCount(w.tokens.cacheRead)}`));
  lines.push(line('API-equiv. cost', formatUsd(w.cost.totalUsd), c.bold));
  lines.push(line('', 'estimate, not a bill', c.dim));
  if (w.cost.vsPlan !== null) lines.push(line('Value / plan', formatRatio(w.cost.vsPlan), c.green));
  if (w.cost.unpricedTokens > 0) lines.push(line('', `+ ${formatCount(w.cost.unpricedTokens)} tokens unpriced`, c.yellow));
  lines.push(line('Models', w.models.map((m) => `${m.family} ${formatPct(m.share)}`).join(' ') || '-'));

  if (w.tools.top.length > 0) {
    lines.push('');
    lines.push(c.dim('Top tools'));
    const max = w.tools.top[0].calls;
    for (const t of w.tools.top) {
      const name = truncate(t.name === 'mcp' ? 'MCP' : t.name, 12).padEnd(12);
      lines.push(`${name} ${c.magenta(bar(t.calls, max, 28))} ${formatCount(t.calls)}`);
    }
  }

  lines.push('');
  lines.push(line('By hour', sparkline(w.rhythm.hourMs), c.cyan));
  lines.push(line('', `${'0'.padEnd(6)}${'6'.padEnd(6)}${'12'.padEnd(6)}${'18'.padEnd(4)}23`, c.dim));
  lines.push(line('Streak', `${w.rhythm.longestStreak} days (current ${w.rhythm.currentStreak})`));
  lines.push(line('Persona', w.persona.title, c.bold));
  lines.push(c.dim(truncate(`  ${w.persona.reason}`, INNER)));
  for (const p of w.projects.top ?? []) lines.push(line('Project', `${truncate(p.name, 24)} ${formatDuration(p.activeMs)}`));
  if (w.tools.mcp.names) lines.push(line('MCP servers', w.tools.mcp.names.join(', ')));

  const out = [`┌${'─'.repeat(BOX_WIDTH - 2)}┐`, ...lines.map(boxLine), `└${'─'.repeat(BOX_WIDTH - 2)}┘`];
  if (written.length > 0) {
    out.push('', c.dim('Written:'));
    for (const p of written) out.push(`  ${fileLink(p, color)}`);
  }
  return out.join('\n');
}
```

- [ ] **Step 4: Run the test to see it pass**

Run: `npx vitest run test/term.test.ts`
Expected: PASS (all tests green, 0 failed).

- [ ] **Step 5: Lint and commit**

```bash
npm run format && npm run lint && npm run typecheck
git add src/term.ts test/term.test.ts
git commit -m "Feat: Add 60-column terminal summary"
```

---

### Task 15: CLI argument parsing

**Files:**
- Create: `src/errors.ts`, `src/cli.ts` (first half: parsing only; Task 16 adds `main`)
- Test: `test/cli-args.test.ts`

**Interfaces:**
- Consumes: constants (Task 1); `isValidTimeZone`, `localMidnight` (Task 3).
- Produces:
```ts
// src/errors.ts
export function userError(message: string): Error;     // err.name === 'UserError' -> exit code 1
export function isUserError(err: unknown): boolean;
// src/cli.ts
export interface CliContext { env: Record<string, string | undefined>; nowMs: number; isTTY: boolean; homeDir: string; systemTz: string }
export type CliMode = 'run' | 'json' | 'dryRun' | 'listFiles' | 'help' | 'version';
export interface CliConfig {
  mode: CliMode; demo: boolean; seed: number; outDir: string; open: boolean; color: boolean;
  claudeDir: string; pricesFile: string | null; periodKind: 'days' | 'month' | 'all';
  sinceMs: number; untilMs: number; idleMs: number; tz: string; includeNames: boolean; planUsd: number | null;
}
export const DEFAULT_SEED: number;                     // 42
export const HELP_TEXT: string;
export function parseCli(argv: string[], ctx: CliContext): CliConfig;   // throws userError
```

- [ ] **Step 1: Write the failing test `test/cli-args.test.ts`**

```ts
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { type CliContext, DEFAULT_SEED, HELP_TEXT, parseCli } from '../src/cli';
import { DAY_MS, DEFAULT_OUT_DIR } from '../src/constants';
import { isUserError } from '../src/errors';

const NOW = Date.parse('2026-10-11T12:00:00Z');
const ctx = (o: Partial<CliContext> = {}): CliContext => ({ env: {}, nowMs: NOW, isTTY: true, homeDir: '/home/me', systemTz: 'UTC', ...o });

function errorOf(fn: () => unknown): Error {
  try {
    fn();
  } catch (err) {
    return err as Error;
  }
  throw new Error('expected an error');
}

describe('parseCli', () => {
  it('defaults: last 30 days, run mode, colors on a TTY', () => {
    const cfg = parseCli([], ctx());
    expect(cfg).toMatchObject({
      mode: 'run', periodKind: 'days', sinceMs: NOW - 30 * DAY_MS, untilMs: NOW, idleMs: 300_000, tz: 'UTC',
      color: true, includeNames: false, planUsd: null, demo: false, seed: DEFAULT_SEED, pricesFile: null, open: false,
    });
    expect(cfg.outDir).toBe(resolve(DEFAULT_OUT_DIR));
  });

  it('defaults --claude-dir to <home>/.claude and honors CLAUDE_CONFIG_DIR and the flag', () => {
    expect(parseCli([], ctx()).claudeDir).toBe(resolve(join('/home/me', '.claude')));
    expect(parseCli([], ctx({ env: { CLAUDE_CONFIG_DIR: '/data/claude' } })).claudeDir).toBe(resolve('/data/claude'));
    expect(parseCli(['--claude-dir', '/x/y'], ctx({ env: { CLAUDE_CONFIG_DIR: '/data/claude' } })).claudeDir).toBe(resolve('/x/y'));
  });

  it('--month uses local midnight of the given timezone', () => {
    const rome = parseCli(['--month', '2026-09', '--tz', 'Europe/Rome'], ctx());
    expect([rome.sinceMs, rome.untilMs]).toEqual([Date.parse('2026-08-31T22:00:00Z'), Date.parse('2026-09-30T22:00:00Z')]);
    const dec = parseCli(['--month', '2026-12'], ctx());
    expect([dec.sinceMs, dec.untilMs]).toEqual([Date.parse('2026-12-01T00:00:00Z'), Date.parse('2027-01-01T00:00:00Z')]);
    expect(dec.periodKind).toBe('month');
  });

  it('--all, --days, --idle, --plan, --seed, --include-names, --prices, --open', () => {
    expect(parseCli(['--all'], ctx()).sinceMs).toBe(0);
    const cfg = parseCli(['--days', '7', '--idle', '10', '--plan', '200', '--seed', '7', '--include-names', '--prices', 'p.json', '--open'], ctx());
    expect(cfg).toMatchObject({ sinceMs: NOW - 7 * DAY_MS, idleMs: 600_000, planUsd: 200, seed: 7, includeNames: true, pricesFile: resolve('p.json'), open: true });
  });

  it('modes', () => {
    expect(parseCli(['--json'], ctx()).mode).toBe('json');
    expect(parseCli(['--dry-run'], ctx()).mode).toBe('dryRun');
    expect(parseCli(['--list-files'], ctx()).mode).toBe('listFiles');
    expect(parseCli(['-h'], ctx()).mode).toBe('help');
    expect(parseCli(['-v'], ctx()).mode).toBe('version');
    expect(parseCli(['--demo'], ctx()).demo).toBe(true);
  });

  it('rejects conflicting flags', () => {
    expect(errorOf(() => parseCli(['--days', '7', '--month', '2026-09'], ctx())).message).toMatch(/only one of --days/);
    expect(errorOf(() => parseCli(['--json', '--dry-run'], ctx())).message).toMatch(/only one of --json/);
    expect(errorOf(() => parseCli(['--demo', '--list-files'], ctx())).message).toMatch(/--demo reads no files/);
  });

  it('rejects bad values as user errors', () => {
    const bad = [
      ['--days', '0'], ['--days', 'abc'], ['--days', '1.5'], ['--days', '99999'], ['--month', '2026-13'], ['--month', '26-09'],
      ['--tz', 'Mars/Base'], ['--idle', '-1'], ['--plan', 'x'], ['--seed', '-3'], ['--bogus'], ['extra-positional'],
    ];
    for (const argv of bad) expect(isUserError(errorOf(() => parseCli(argv, ctx()))), argv.join(' ')).toBe(true);
  });

  it('turns colors off for NO_COLOR, --no-color, non-TTY and --json', () => {
    expect(parseCli([], ctx({ env: { NO_COLOR: '1' } })).color).toBe(false);
    expect(parseCli(['--no-color'], ctx()).color).toBe(false);
    expect(parseCli([], ctx({ isTTY: false })).color).toBe(false);
    expect(parseCli(['--json'], ctx()).color).toBe(false);
  });

  it('HELP_TEXT lists every flag', () => {
    for (const flag of ['--days', '--month', '--all', '--json', '--demo', '--seed', '--dry-run', '--list-files', '--out', '--include-names', '--plan', '--prices', '--idle', '--tz', '--claude-dir', '--no-color', '--open', '--help', '--version']) {
      expect(HELP_TEXT).toContain(flag);
    }
  });
});
```

- [ ] **Step 2: Run the test to see it fail**

Run: `npx vitest run test/cli-args.test.ts`
Expected: FAIL with `Failed to resolve import "../src/cli"`.

- [ ] **Step 3: Write `src/errors.ts`**

```ts
/**
 * What: marks errors caused by the user's input or environment (exit code 1).
 * Why: the CLI must tell "bad flag / no data" (exit 1, short message) apart from
 * bugs (exit 2, stack trace) without introducing error classes.
 */

export function userError(message: string): Error {
  const err = new Error(message);
  err.name = 'UserError';
  return err;
}

export function isUserError(err: unknown): boolean {
  return err instanceof Error && err.name === 'UserError';
}
```

- [ ] **Step 4: Write `src/cli.ts` (parsing part)**

```ts
/**
 * What: command-line parsing (pure) and, from Task 16, the main() that runs the pipeline.
 * Why: parseCli() takes argv plus a context object (env, clock, home dir) and
 * returns a plain config, so every flag rule is unit-tested without spawning a process.
 */
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { APP_NAME, APP_TAGLINE, DAY_MS, DEFAULT_DAYS, DEFAULT_IDLE_MS, DEFAULT_OUT_DIR, MAX_DAYS, VERSION } from './constants';
import { userError } from './errors';
import { isValidTimeZone, localMidnight } from './time';

export interface CliContext { env: Record<string, string | undefined>; nowMs: number; isTTY: boolean; homeDir: string; systemTz: string }
export type CliMode = 'run' | 'json' | 'dryRun' | 'listFiles' | 'help' | 'version';
export interface CliConfig {
  mode: CliMode; demo: boolean; seed: number; outDir: string; open: boolean; color: boolean;
  claudeDir: string; pricesFile: string | null; periodKind: 'days' | 'month' | 'all';
  sinceMs: number; untilMs: number; idleMs: number; tz: string; includeNames: boolean; planUsd: number | null;
}

// Any fixed value works: the point is that --demo looks the same on every run.
export const DEFAULT_SEED = 42;

const OPTIONS = {
  days: { type: 'string' }, month: { type: 'string' }, all: { type: 'boolean' },
  json: { type: 'boolean' }, demo: { type: 'boolean' }, seed: { type: 'string' },
  'dry-run': { type: 'boolean' }, 'list-files': { type: 'boolean' }, out: { type: 'string' },
  'include-names': { type: 'boolean' }, plan: { type: 'string' }, prices: { type: 'string' },
  idle: { type: 'string' }, tz: { type: 'string' }, 'claude-dir': { type: 'string' },
  'no-color': { type: 'boolean' }, open: { type: 'boolean' },
  help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' },
} as const;

export const HELP_TEXT = `${APP_NAME} ${VERSION} - ${APP_TAGLINE}
Reads the Claude Code transcripts on this machine and prints your month as a receipt.
100% offline: no network, no account, no upload.

Usage: npx ${APP_NAME} [options]

Period (default: last ${DEFAULT_DAYS} days)
  --days <n>           last n days
  --month <YYYY-MM>    a calendar month in your time zone
  --all                everything still on disk (Claude Code keeps ~30 days by default)

Output
  --out <dir>          folder for the images (default ./${DEFAULT_OUT_DIR}/)
  --json               print the numbers as JSON instead of rendering images
  --open               open receipt.png when done
  --no-color           no colors (NO_COLOR is respected too)

Trust
  --dry-run            list the files that would be read and what is extracted; opens nothing
  --list-files         list the transcript files that would be read, then exit
  --demo               fake data, reads nothing (screenshots, CI); --seed <n> changes it

Numbers
  --include-names      show project and MCP server names (hidden by default)
  --plan <usd>         your monthly plan price; adds "value / plan"
  --prices <file>      JSON price table that extends the built-in one
  --idle <min>         idle gap not counted as active time (default 5)
  --tz <iana>          time zone for hours and days (default: system)
  --claude-dir <path>  Claude Code data folder (default $CLAUDE_CONFIG_DIR or ~/.claude)

  -h, --help           show this help
  -v, --version        print the version`;

function parseFlags(argv: string[]) {
  try {
    return parseArgs({ args: argv, options: OPTIONS, strict: true, allowPositionals: false }).values;
  } catch (err) {
    throw userError(`${(err as Error).message}\nRun with --help to see the options.`);
  }
}

function positiveNumber(value: string, flag: string): number {
  const n = Number(value);
  if (value.trim() === '' || !Number.isFinite(n) || n <= 0) throw userError(`--${flag} must be a positive number, got "${value}"`);
  return n;
}

function wholeNumber(value: string, flag: string, min: number, max: number): number {
  const n = Number(value);
  if (!/^\d+$/.test(value) || n < min || n > max) throw userError(`--${flag} must be a whole number from ${min} to ${max}, got "${value}"`);
  return n;
}

export function parseCli(argv: string[], ctx: CliContext): CliConfig {
  const v = parseFlags(argv);

  if ([v.days !== undefined, v.month !== undefined, v.all === true].filter(Boolean).length > 1) {
    throw userError('Use only one of --days, --month, --all.');
  }
  if ([v.json, v['dry-run'], v['list-files']].filter(Boolean).length > 1) {
    throw userError('Use only one of --json, --dry-run, --list-files.');
  }
  if (v.demo && (v['dry-run'] || v['list-files'])) {
    throw userError('--demo reads no files, so --dry-run and --list-files do not apply.');
  }

  const tz = v.tz ?? ctx.systemTz;
  if (!isValidTimeZone(tz)) throw userError(`--tz: unknown time zone "${tz}" (use an IANA name such as Europe/Rome)`);

  let sinceMs: number;
  let untilMs: number;
  let periodKind: CliConfig['periodKind'];
  if (v.month !== undefined) {
    const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(v.month);
    if (!m) throw userError(`--month must look like 2026-09, got "${v.month}"`);
    const year = Number(m[1]);
    const month = Number(m[2]);
    const next = month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, '0')}-01`;
    sinceMs = localMidnight(`${v.month}-01`, tz);
    untilMs = localMidnight(next, tz);
    periodKind = 'month';
  } else if (v.all) {
    sinceMs = 0;
    untilMs = ctx.nowMs;
    periodKind = 'all';
  } else {
    const days = v.days === undefined ? DEFAULT_DAYS : wholeNumber(v.days, 'days', 1, MAX_DAYS);
    sinceMs = ctx.nowMs - days * DAY_MS;
    untilMs = ctx.nowMs;
    periodKind = 'days';
  }

  const mode: CliMode = v.help ? 'help' : v.version ? 'version' : v.json ? 'json' : v['dry-run'] ? 'dryRun' : v['list-files'] ? 'listFiles' : 'run';
  return {
    mode,
    demo: v.demo === true,
    seed: v.seed === undefined ? DEFAULT_SEED : wholeNumber(v.seed, 'seed', 0, 2 ** 32 - 1),
    outDir: resolve(v.out ?? DEFAULT_OUT_DIR),
    open: v.open === true,
    // Colors only for humans: a TTY, no NO_COLOR, no --no-color, and never inside --json.
    color: !v['no-color'] && !ctx.env.NO_COLOR && ctx.isTTY && mode === 'run',
    claudeDir: resolve(v['claude-dir'] ?? (ctx.env.CLAUDE_CONFIG_DIR || join(ctx.homeDir, '.claude'))),
    pricesFile: v.prices ? resolve(v.prices) : null,
    periodKind,
    sinceMs,
    untilMs,
    idleMs: v.idle === undefined ? DEFAULT_IDLE_MS : positiveNumber(v.idle, 'idle') * 60_000,
    tz,
    includeNames: v['include-names'] === true,
    planUsd: v.plan === undefined ? null : positiveNumber(v.plan, 'plan'),
  };
}
```

- [ ] **Step 5: Run the test to see it pass**

Run: `npx vitest run test/cli-args.test.ts`
Expected: PASS (all tests green, 0 failed).

- [ ] **Step 6: Lint and commit**

```bash
npm run format && npm run lint && npm run typecheck
git add src/errors.ts src/cli.ts test/cli-args.test.ts
git commit -m "Feat: Add CLI argument parsing with validation"
```

---

### Task 16: Pipeline, output, open, build

Wires everything: `main()` in `src/cli.ts`, rendering of all cards, all-or-nothing file writing, `--open`, the error messages of spec §12, and the tsup bundle.

**Files:**
- Create: `src/render/all.ts`, `src/output.ts`, `src/open.ts`, `src/bin.ts`, `tsup.config.ts`
- Modify: `src/cli.ts` (replace the import block; append `Io`, `defaultIo`, `collectEvents`, `dryRunText`, `main`)
- Test: `test/output.test.ts`, `test/cli-run.test.ts`

**Interfaces:**
- Consumes: everything from Tasks 2-15 (`claudeCode`, `aggregate`, `demoEvents`, `PRICES`, `loadPriceTable`, `mergePriceTables`, `receiptCard`, `activityCard`, `reportHtml`, `renderSvg`, `svgToPng`, `summary`, `parseCli`, `userError`, `isUserError`, `localParts`, `systemTimeZone`, `SIZE`).
- Produces:
```ts
// src/output.ts
export interface OutputFile { name: string; data: string | Uint8Array }
export function writeOutputs(outDir: string, files: OutputFile[]): Promise<string[]>;   // throws userError, writes nothing on failure
// src/open.ts
export function openCommand(path: string, platform: NodeJS.Platform): [string, string[]];
export function openFile(path: string, platform?: NodeJS.Platform): void;
// src/render/all.ts
export function renderAll(w: Wrapped, opts?: { forceWasm?: boolean }): Promise<{ files: OutputFile[]; warnings: string[] }>;
// src/cli.ts (additions)
export interface Io { out(text: string): void; err(text: string): void; progress(done: number, total: number): void; ctx: CliContext; forceWasm?: boolean }
export function defaultIo(): Io;
export function collectEvents(adapter: AgentAdapter, files: SourceFile[], stats: SourceStats, io: Io): Promise<Event[]>;
export function dryRunText(files: SourceFile[], cfg: CliConfig): string;
export function main(argv: string[], io?: Io): Promise<number>;            // exit code 0 / 1 / 2
```

- [ ] **Step 1: Write the failing tests**

`test/output.test.ts`:
```ts
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isUserError } from '../src/errors';
import { openCommand } from '../src/open';
import { writeOutputs } from '../src/output';
import { tmpDir } from './helpers/pipeline';

describe('writeOutputs', () => {
  it('writes all files and returns their paths', async () => {
    const dir = join(tmpDir(), 'out');
    const paths = await writeOutputs(dir, [{ name: 'a.txt', data: 'hello' }, { name: 'b.bin', data: new Uint8Array([1, 2]) }]);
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
  it('uses open on macOS, xdg-open on Linux, cmd /c start on win32', () => {
    expect(openCommand('/x/r.png', 'darwin')).toEqual(['open', ['/x/r.png']]);
    expect(openCommand('/x/r.png', 'linux')).toEqual(['xdg-open', ['/x/r.png']]);
    expect(openCommand('C:\\x\\r.png', 'win32')).toEqual(['cmd', ['/c', 'start', '', 'C:\\x\\r.png']]);
  });
});
```

`test/cli-run.test.ts`:
```ts
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { type CliContext, type Io, main } from '../src/cli';
import { VERSION } from '../src/constants';
import { PROJECT_MAIN, writeFixtureTree } from './helpers/fixture';
import { tmpDir } from './helpers/pipeline';
import { pngInfo } from './helpers/png';

const NOW = Date.parse('2026-10-11T12:00:00Z');

function fakeIo(ctx: Partial<CliContext> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const io: Io = {
    out: (s) => out.push(s),
    err: (s) => err.push(s),
    progress: () => undefined,
    ctx: { env: {}, nowMs: NOW, isTTY: false, homeDir: tmpDir('br-home-'), systemTz: 'UTC', ...ctx },
  };
  return { io, stdout: () => out.join('\n'), stderr: () => err.join('\n') };
}

function fixtureRoot(): string {
  const root = tmpDir('br-claude-');
  writeFixtureTree(root);
  return root;
}

const OUTPUT_FILES = ['activity.png', 'activity.svg', 'receipt-compact.png', 'receipt-compact.svg', 'receipt.png', 'receipt.svg', 'report.html'];

function expectImages(outDir: string): void {
  expect(readdirSync(outDir).sort()).toEqual(OUTPUT_FILES);
  expect(pngInfo(readFileSync(join(outDir, 'receipt.png')))).toMatchObject({ isPng: true, width: 1080, height: 1920 });
  expect(pngInfo(readFileSync(join(outDir, 'receipt-compact.png')))).toMatchObject({ isPng: true, width: 1080, height: 1350 });
  expect(pngInfo(readFileSync(join(outDir, 'activity.png')))).toMatchObject({ isPng: true, width: 1080, height: 1350 });
}

describe('main', () => {
  it('--demo writes the three PNGs, the SVGs and report.html', async () => {
    const outDir = join(tmpDir(), 'out');
    const t = fakeIo();
    expect(await main(['--demo', '--out', outDir], t.io)).toBe(0);
    expectImages(outDir);
    expect(t.stdout()).toContain('DEMO DATA');
    expect(t.stdout()).toContain(join(outDir, 'receipt.png'));
  });

  it('renders the fixture month end to end', async () => {
    const outDir = join(tmpDir(), 'out');
    const t = fakeIo();
    expect(await main(['--claude-dir', fixtureRoot(), '--out', outDir], t.io)).toBe(0);
    expectImages(outDir);
    expect(t.stderr()).toMatch(/not priced/); // claude-unknown-9
  });

  it('renders with the WASM fallback too', async () => {
    const outDir = join(tmpDir(), 'out');
    const t = fakeIo();
    t.io.forceWasm = true;
    expect(await main(['--demo', '--out', outDir], t.io)).toBe(0);
    expectImages(outDir);
  });

  it('--json on the fixture prints the Wrapped totals', async () => {
    const t = fakeIo();
    expect(await main(['--json', '--claude-dir', fixtureRoot()], t.io)).toBe(0);
    const w = JSON.parse(t.stdout());
    expect(w.tokens.output).toBe(1850);
    expect(w.sessions.count).toBe(2);
  });

  it('--json output contains no private strings', async () => {
    const t = fakeIo();
    await main(['--json', '--claude-dir', fixtureRoot()], t.io);
    for (const s of ['secret', 'acme', 'login', 'side-project', 'github', '/home/user', 'feature/']) expect(t.stdout()).not.toContain(s);
  });

  it('--include-names reveals project names', async () => {
    const t = fakeIo();
    await main(['--json', '--include-names', '--claude-dir', fixtureRoot()], t.io);
    expect(t.stdout()).toContain(PROJECT_MAIN);
  });

  it('exits 1 with a clear message when there are no transcripts', async () => {
    const empty = tmpDir('br-empty-');
    const t = fakeIo();
    expect(await main(['--claude-dir', empty], t.io)).toBe(1);
    for (const s of [join(empty, 'projects'), '--claude-dir', 'CLAUDE_CONFIG_DIR', 'Claude Code only', '--demo']) expect(t.stderr()).toContain(s);
  });

  it('suggests --all when transcripts exist only outside the period', async () => {
    const t = fakeIo({ nowMs: Date.parse('2027-03-01T00:00:00Z') });
    expect(await main(['--claude-dir', fixtureRoot()], t.io)).toBe(1);
    expect(t.stderr()).toMatch(/older transcript files exist/);
    expect(t.stderr()).toContain('--all');
  });

  it('exits 1 when files exist but no event is in the period', async () => {
    const t = fakeIo();
    expect(await main(['--claude-dir', fixtureRoot(), '--month', '2026-07'], t.io)).toBe(1);
    expect(t.stderr()).toContain('No activity between 2026-07-01 and 2026-07-31');
    expect(t.stderr()).toContain('2026-08-01 .. 2026-10-02');
    expect(t.stderr()).toContain('--all');
  });

  it('--dry-run lists the files and creates nothing', async () => {
    const outDir = join(tmpDir(), 'out');
    const t = fakeIo();
    expect(await main(['--dry-run', '--claude-dir', fixtureRoot(), '--out', outDir], t.io)).toBe(0);
    expect(t.stdout()).toContain('s1.jsonl');
    expect(t.stdout()).toContain('agent-a1.jsonl');
    expect(t.stdout()).not.toMatch(/history\.jsonl|credentials|MEMORY/);
    expect(t.stdout()).toContain('hidden');
    expect(existsSync(outDir)).toBe(false);
  });

  it('--list-files prints sizes and paths', async () => {
    const t = fakeIo();
    expect(await main(['--list-files', '--claude-dir', fixtureRoot()], t.io)).toBe(0);
    expect(t.stdout().split('\n')).toHaveLength(4);
  });

  it('--prices can price an unknown model', async () => {
    const file = join(tmpDir(), 'prices.json');
    writeFileSync(file, JSON.stringify({ date: '2026-12-01', rules: [{ id: 'claude-unknown-9', price: { in: 1, out: 1, cw5m: 1, cw1h: 1, cr: 1 } }] }));
    const t = fakeIo();
    expect(await main(['--json', '--claude-dir', fixtureRoot(), '--prices', file], t.io)).toBe(0);
    const w = JSON.parse(t.stdout());
    expect(w.cost.unpricedTokens).toBe(0);
    expect(w.cost.priceTableDate).toBe('2026-12-01');
  });

  it('a malformed --prices file is a user error', async () => {
    const file = join(tmpDir(), 'prices.json');
    writeFileSync(file, '{');
    const t = fakeIo();
    expect(await main(['--json', '--demo', '--prices', file], t.io)).toBe(1);
    expect(t.stderr()).toContain('--prices');
  });

  it('exits 1 when --out cannot be written', async () => {
    const file = join(tmpDir(), 'not-a-dir');
    writeFileSync(file, 'x');
    const t = fakeIo();
    expect(await main(['--demo', '--out', join(file, 'out')], t.io)).toBe(1);
    expect(t.stderr()).toContain('Cannot write');
  });

  it('rejects bad flags with exit 1', async () => {
    const t = fakeIo();
    expect(await main(['--days', 'x'], t.io)).toBe(1);
    expect(t.stderr()).toMatch(/^error: /);
  });

  it('--help and --version', async () => {
    const help = fakeIo();
    expect(await main(['--help'], help.io)).toBe(0);
    expect(help.stdout()).toContain('--dry-run');
    const version = fakeIo();
    expect(await main(['--version'], version.io)).toBe(0);
    expect(version.stdout()).toBe(VERSION);
  });
});
```

- [ ] **Step 2: Run the tests to see them fail**

Run: `npx vitest run test/output.test.ts test/cli-run.test.ts`
Expected: FAIL with `Failed to resolve import "../src/open"` / `"../src/output"` and `main` not exported from `../src/cli`.

- [ ] **Step 3: Write `src/output.ts` and `src/open.ts`**

`src/output.ts`:
```ts
/**
 * What: writes the output files into the --out folder.
 * Why: all-or-nothing (spec §12): every file is first written under a temporary
 * name, and only when all of them succeeded are they renamed into place. We never
 * write anywhere else.
 */
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { userError } from './errors';

export interface OutputFile { name: string; data: string | Uint8Array }

const tempName = (name: string) => `.${name}.tmp`;

export async function writeOutputs(outDir: string, files: OutputFile[]): Promise<string[]> {
  const temps: string[] = [];
  try {
    await mkdir(outDir, { recursive: true });
    for (const f of files) {
      const temp = join(outDir, tempName(f.name));
      await writeFile(temp, f.data);
      temps.push(temp);
    }
  } catch (err) {
    await Promise.all(temps.map((t) => rm(t, { force: true })));
    throw userError(`Cannot write to ${outDir}: ${(err as Error).message}`);
  }
  const written: string[] = [];
  for (const f of files) {
    const final = join(outDir, f.name);
    await rename(join(outDir, tempName(f.name)), final); // replaces a file from a previous run
    written.push(final);
  }
  return written;
}
```

`src/open.ts`:
```ts
/**
 * What: opens receipt.png with the system image viewer (--open).
 * Why: the only file allowed to use child_process (the offline test enforces it).
 * No shell is used, except cmd's built-in `start` on Windows.
 */
import { spawn } from 'node:child_process';

export function openCommand(path: string, platform: NodeJS.Platform): [string, string[]] {
  if (platform === 'darwin') return ['open', [path]];
  // The empty argument is start's window title, so paths with spaces are not taken as the title.
  if (platform === 'win32') return ['cmd', ['/c', 'start', '', path]];
  return ['xdg-open', [path]];
}

export function openFile(path: string, platform: NodeJS.Platform = process.platform): void {
  const [command, args] = openCommand(path, platform);
  const child = spawn(command, args, { detached: true, stdio: 'ignore', windowsHide: true });
  child.on('error', () => {
    // No viewer installed: the path is already printed, so stay quiet.
  });
  child.unref();
}
```

- [ ] **Step 4: Write `src/render/all.ts`**

```ts
/**
 * What: renders the three cards (SVG + PNG) and report.html for one Wrapped.
 * Why: cli.ts imports this file lazily, so --json, --help and --dry-run never load
 * satori or resvg and start fast (spec §9).
 */
import type { OutputFile } from '../output';
import type { Wrapped } from '../types';
import { activityCard } from './activity';
import { type SvgCard, reportHtml } from './html';
import { renderSvg, svgToPng } from './png';
import { receiptCard } from './receipt';
import { SIZE } from './theme';

export async function renderAll(w: Wrapped, opts: { forceWasm?: boolean } = {}): Promise<{ files: OutputFile[]; warnings: string[] }> {
  const cards = [
    { name: 'receipt', tree: receiptCard(w, { compact: false }), ...SIZE.full },
    { name: 'receipt-compact', tree: receiptCard(w, { compact: true }), ...SIZE.compact },
    { name: 'activity', tree: activityCard(w), ...SIZE.activity },
  ];
  const files: OutputFile[] = [];
  const svgs: SvgCard[] = [];
  const warnings = new Set<string>(); // the same fallback warning would repeat for each card
  for (const card of cards) {
    const svg = await renderSvg(card.tree, card.width, card.height);
    svgs.push({ name: card.name, svg, width: card.width, height: card.height });
    files.push({ name: `${card.name}.svg`, data: svg });
    const { png, warning } = await svgToPng(svg, opts);
    if (warning) warnings.add(warning);
    if (png) files.push({ name: `${card.name}.png`, data: png });
  }
  files.push({ name: 'report.html', data: reportHtml(w, svgs) });
  return { files, warnings: [...warnings] };
}
```

- [ ] **Step 5: Extend `src/cli.ts`**

Replace the import block at the top of `src/cli.ts` with:
```ts
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { claudeCode } from './adapters/claude-code';
import { aggregate } from './aggregate';
import { APP_NAME, APP_TAGLINE, DAY_MS, DEFAULT_DAYS, DEFAULT_IDLE_MS, DEFAULT_OUT_DIR, MAX_DAYS, REPO_URL, VERSION } from './constants';
import { demoEvents } from './demo';
import { isUserError, userError } from './errors';
import { openFile } from './open';
import { writeOutputs } from './output';
import { PRICES, loadPriceTable, mergePriceTables } from './prices';
import { summary } from './term';
import { isValidTimeZone, localMidnight, localParts, systemTimeZone } from './time';
import type { AgentAdapter, Event, Options, PriceTable, SourceFile, SourceStats } from './types';
```

Append to the end of `src/cli.ts`:
```ts
// ---------------------------------------------------------------- running the pipeline

/** Everything main() needs from the outside world, so tests can run it in-process. */
export interface Io {
  out(text: string): void; // stdout: data (summary, JSON, file lists)
  err(text: string): void; // stderr: warnings and errors
  progress(done: number, total: number): void;
  ctx: CliContext;
  forceWasm?: boolean; // tests only: exercise the WASM renderer
}

export function defaultIo(): Io {
  const stderrIsTTY = Boolean(process.stderr.isTTY);
  return {
    out: (text) => {
      process.stdout.write(`${text}\n`);
    },
    err: (text) => {
      process.stderr.write(`${text}\n`);
    },
    progress: (done, total) => {
      if (!stderrIsTTY) return;
      // \r rewrites the same line; ESC[K clears it when we are done.
      process.stderr.write(done < total ? `\rReading transcripts ${done}/${total}` : '\r\u001b[K');
    },
    ctx: { env: process.env, nowMs: Date.now(), isTTY: Boolean(process.stdout.isTTY), homeDir: homedir(), systemTz: systemTimeZone() },
  };
}

export async function collectEvents(adapter: AgentAdapter, files: SourceFile[], stats: SourceStats, io: Io): Promise<Event[]> {
  const events: Event[] = [];
  for (let i = 0; i < files.length; i++) {
    io.progress(i, files.length);
    try {
      for await (const e of adapter.read(files[i], stats)) events.push(e);
    } catch (err) {
      // Permission denied, or the file vanished during the scan: skip it and go on (spec §12).
      io.err(`warning: skipped ${files[i].path}: ${(err as Error).message}`);
    }
  }
  io.progress(files.length, files.length);
  return events;
}

export function dryRunText(files: SourceFile[], cfg: CliConfig): string {
  const totalBytes = files.reduce((s, f) => s + f.size, 0);
  return [
    'Dry run: no file was opened. These files WOULD be read (size in bytes):',
    ...files.map((f) => `${String(f.size).padStart(12)}  ${f.path}`),
    `${files.length} files, ${(totalBytes / 1_048_576).toFixed(1)} MB, modified since ${localParts(cfg.sinceMs, cfg.tz).date}.`,
    '',
    'Extracted from each line: type, timestamp, sessionId, message id, model, token usage,',
    'tool names, file extension and line counts of edits, is_error, isSidechain/isMeta flags.',
    'Prompt and reply text: read in memory only to measure length and count the fixed',
    'words in src/vocab.ts, then discarded.',
    'Never read: tool output, Bash commands, thinking, cwd, git branch, credentials,',
    'history.jsonl, settings, anything outside <claude-dir>/projects.',
    '',
    'On the image, in the terminal and in --json: numbers, tool names, model families,',
    'file extensions and word counters.',
    cfg.includeNames
      ? 'Project and MCP server names: SHOWN (--include-names).'
      : 'Project and MCP server names: hidden (add --include-names to show them).',
    `Images would be written to: ${cfg.outDir}`,
  ].join('\n');
}

function periodText(cfg: CliConfig): string {
  return `${localParts(cfg.sinceMs, cfg.tz).date} and ${localParts(cfg.untilMs - 1, cfg.tz).date}`;
}

function noTranscriptsMessage(claudeDir: string): string {
  return [
    `No Claude Code transcripts found in ${join(claudeDir, 'projects')}.`,
    'If your data lives elsewhere, pass --claude-dir <path> or set CLAUDE_CONFIG_DIR.',
    `(${APP_NAME} reads Claude Code only for now.)`,
    'Try --demo to see a sample receipt.',
  ].join('\n');
}

function noActivityMessage(cfg: CliConfig, events: Event[]): string {
  let first = Number.POSITIVE_INFINITY;
  let last = Number.NEGATIVE_INFINITY;
  for (const e of events) {
    first = Math.min(first, e.ts);
    last = Math.max(last, e.ts);
  }
  const range = events.length > 0
    ? `Your transcripts cover ${localParts(first, cfg.tz).date} .. ${localParts(last, cfg.tz).date}.`
    : 'The transcript files contain no readable events.';
  return [`No activity between ${periodText(cfg)}.`, range, 'Try --all to use everything on disk.'].join('\n');
}

async function loadPrices(path: string | null): Promise<PriceTable> {
  if (!path) return PRICES;
  try {
    return mergePriceTables(PRICES, loadPriceTable(JSON.parse(await readFile(path, 'utf8'))));
  } catch (err) {
    throw userError(`--prices ${path}: ${(err as Error).message}`);
  }
}

async function run(argv: string[], io: Io): Promise<number> {
  const cfg = parseCli(argv, io.ctx);
  if (cfg.mode === 'help') {
    io.out(HELP_TEXT);
    return 0;
  }
  if (cfg.mode === 'version') {
    io.out(VERSION);
    return 0;
  }

  const options: Options = {
    sinceMs: cfg.sinceMs, untilMs: cfg.untilMs, idleMs: cfg.idleMs, tz: cfg.tz, includeNames: cfg.includeNames,
    planUsdPerMonth: cfg.planUsd ?? undefined, prices: await loadPrices(cfg.pricesFile), demo: cfg.demo,
  };
  const stats: SourceStats = { files: 0, lines: 0, skippedLines: 0, bytes: 0 };
  let events: Event[];
  if (cfg.demo) {
    events = demoEvents(cfg.seed, cfg.sinceMs, cfg.untilMs); // reads no file at all
  } else {
    const files = await claudeCode.discover({ configDir: cfg.claudeDir, sinceMs: cfg.sinceMs });
    if (cfg.mode === 'listFiles') {
      for (const f of files) io.out(`${String(f.size).padStart(12)}  ${f.path}`);
      io.err(`${files.length} files`);
      return 0;
    }
    if (cfg.mode === 'dryRun') {
      io.out(dryRunText(files, cfg));
      return 0;
    }
    if (files.length === 0) {
      // Plan decision D15: "nothing in this period" and "nothing at all" need different advice.
      const older = await claudeCode.discover({ configDir: cfg.claudeDir, sinceMs: 0 });
      if (older.length > 0) {
        throw userError(`No transcripts modified between ${periodText(cfg)}; ${older.length} older transcript files exist. Try --all.`);
      }
      throw userError(noTranscriptsMessage(cfg.claudeDir));
    }
    events = await collectEvents(claudeCode, files, stats, io);
  }

  const w = aggregate(events, options, stats);
  if (w.sessions.count === 0) throw userError(noActivityMessage(cfg, events));
  for (const warning of w.warnings) io.err(`warning: ${warning}`);

  if (cfg.mode === 'json') {
    io.out(JSON.stringify(w, null, 2));
    return 0;
  }

  const { renderAll } = await import('./render/all'); // lazy: satori/resvg load only when rendering
  const rendered = await renderAll(w, { forceWasm: io.forceWasm });
  for (const warning of rendered.warnings) io.err(`warning: ${warning}`);
  const written = await writeOutputs(cfg.outDir, rendered.files);
  io.out(summary(w, written, cfg.color));
  const receipt = written.find((p) => p.endsWith('receipt.png'));
  if (cfg.open && receipt) openFile(receipt);
  return 0;
}

/** Runs the CLI and returns the exit code: 0 ok, 1 user error, 2 internal error (spec §9). */
export async function main(argv: string[], io: Io = defaultIo()): Promise<number> {
  try {
    return await run(argv, io);
  } catch (err) {
    if (isUserError(err)) {
      io.err(`error: ${(err as Error).message}`);
      return 1;
    }
    io.err(`internal error: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`);
    io.err(`Please report it at ${REPO_URL}/issues`);
    return 2;
  }
}
```

- [ ] **Step 6: Write `src/bin.ts` and `tsup.config.ts`**

`src/bin.ts`:
```ts
/**
 * What: the program entry point, bundled to dist/cli.mjs.
 * Why: separate from cli.ts so tests can import main() without running it.
 * Sets process.exitCode instead of calling process.exit(), so pending output is flushed.
 */
import { main } from './cli';

process.exitCode = await main(process.argv.slice(2));
```

`tsup.config.ts`:
```ts
import { defineConfig } from 'tsup';

// One ESM file for npx (spec §4). satori and picocolors are bundled; the resvg packages stay
// external because npm must install the native binary for the user's platform and the .wasm file.
export default defineConfig({
  entry: { cli: 'src/bin.ts' },
  format: ['esm'],
  platform: 'node',
  target: 'node20',
  outExtension: () => ({ js: '.mjs' }),
  minify: true,
  clean: true,
  splitting: false,
  noExternal: ['satori', 'picocolors'],
  external: ['@resvg/resvg-js', '@resvg/resvg-wasm'],
  banner: {
    // Shebang for the bin, and a real `require` for bundled CommonJS code that calls require() on Node built-ins
    // (esbuild's ESM output cannot provide one by itself).
    js: "#!/usr/bin/env node\nimport { createRequire as __createRequire } from 'node:module';\nconst require = __createRequire(import.meta.url);",
  },
});
```

- [ ] **Step 7: Run the tests to see them pass**

Run: `npx vitest run test/output.test.ts test/cli-run.test.ts`
Expected: PASS (all tests green, 0 failed). The render tests take a few seconds each.

- [ ] **Step 8: Build and run the bundle**

Run:
```bash
cd /home/alessio/Documents/HackClub/AgentWrapped_AI
npm run build && head -c 60 dist/cli.mjs && echo
node dist/cli.mjs --version
rm -rf /tmp/br-demo && node dist/cli.mjs --demo --out /tmp/br-demo --no-color; echo "exit=$?"
ls /tmp/br-demo
node dist/cli.mjs --json --demo | head -c 200; echo
node dist/cli.mjs --claude-dir /tmp/br-does-not-exist; echo "exit=$?"
```
Expected:
- `dist/cli.mjs` starts with `#!/usr/bin/env node`.
- `--version` prints `0.1.0`.
- The demo run prints the 60-column box with `DEMO DATA`, then `Written:` and 7 paths; `exit=0`.
- `ls` shows `activity.png activity.svg receipt-compact.png receipt-compact.svg receipt.png receipt.svg report.html`.
- `--json --demo` prints JSON starting with `{` and `"app"`.
- The missing dir run prints `error: No Claude Code transcripts found in /tmp/br-does-not-exist/projects.` and `exit=1`.

Never run the CLI without `--demo` or a fixture `--claude-dir` in this plan: that would read the real `~/.claude` (private).

- [ ] **Step 9: Full suite, lint, commit**

```bash
npm test && npm run format && npm run lint && npm run typecheck
git add src/cli.ts src/bin.ts src/output.ts src/open.ts src/render/all.ts tsup.config.ts test/output.test.ts test/cli-run.test.ts
git commit -m "Feat: Wire the CLI pipeline, outputs and bundle"
```

---

### Task 17: Offline enforcement tests

**Files:**
- Test: `test/offline-static.test.ts`, `test/offline-dynamic.test.ts`

**Interfaces:**
- Consumes: `main`, `Io` (Task 16); fixture (Task 7); `tmpDir` (Task 9); `pngInfo` (Task 11).
- Produces: nothing used by other tasks.

- [ ] **Step 1: Write `test/offline-static.test.ts`**

```ts
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Spec §10.1 point 1: no networking module or API may appear anywhere in src/.
const NETWORK_PATTERNS: [string, RegExp][] = [
  ['network module', /['"](node:)?(http|https|http2|net|tls|dgram|dns)(\/[a-z]+)?['"]/],
  ['fetch call', /\bfetch\s*\(/],
  ['XMLHttpRequest', /XMLHttpRequest/],
  ['WebSocket', /WebSocket/],
];
const CHILD_PROCESS = /['"](node:)?child_process['"]/;

function listFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? listFiles(full) : [full];
  });
}

export function violations(source: string): string[] {
  return NETWORK_PATTERNS.filter(([, re]) => re.test(source)).map(([name]) => name);
}

describe('static offline check', () => {
  it('the checker catches what it should', () => {
    expect(violations(`import http from 'node:http';`)).toEqual(['network module']);
    expect(violations(`import { connect } from "net";`)).toEqual(['network module']);
    expect(violations(`await fetch (url)`)).toEqual(['fetch call']);
    expect(violations(`const x = 'https://example.com';`)).toEqual([]);
  });

  it('no networking code in src/', () => {
    const found = listFiles('src').flatMap((f) => violations(readFileSync(f, 'utf8')).map((v) => `${f}: ${v}`));
    expect(found).toEqual([]);
  });

  it('child_process is used only in src/open.ts', () => {
    const users = listFiles('src').filter((f) => CHILD_PROCESS.test(readFileSync(f, 'utf8')));
    expect(users.map((f) => f.replaceAll('\\', '/'))).toEqual(['src/open.ts']);
  });
});
```

- [ ] **Step 2: Write `test/offline-dynamic.test.ts`**

```ts
import dns from 'node:dns';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Io, main } from '../src/cli';
import { writeFixtureTree } from './helpers/fixture';
import { tmpDir } from './helpers/pipeline';
import { pngInfo } from './helpers/png';

// Spec §10.1 point 2: replace every way Node can open a connection with a function that
// throws, then run the whole pipeline, bundled dependencies (satori, resvg) included.
const attempts: string[] = [];
const block = (name: string) => () => {
  attempts.push(name);
  throw new Error(`NETWORK ACCESS ATTEMPTED: ${name}`);
};
const original = {
  fetch: globalThis.fetch,
  connect: net.Socket.prototype.connect,
  lookup: dns.lookup,
  httpRequest: http.request,
  httpGet: http.get,
  httpsRequest: https.request,
  httpsGet: https.get,
};

function quietIo(): Io {
  const ctx = { env: {}, nowMs: Date.parse('2026-10-11T12:00:00Z'), isTTY: false, homeDir: tmpDir('br-home-'), systemTz: 'UTC' };
  return { out: () => undefined, err: () => undefined, progress: () => undefined, ctx };
}

beforeAll(async () => {
  // Load the lazy modules first, so only runtime behavior is under test.
  await import('../src/render/all');
  await import('@resvg/resvg-js').catch(() => undefined);
  await import('@resvg/resvg-wasm');
  globalThis.fetch = block('fetch') as unknown as typeof fetch;
  net.Socket.prototype.connect = block('net.Socket.connect') as unknown as typeof net.Socket.prototype.connect;
  dns.lookup = block('dns.lookup') as unknown as typeof dns.lookup;
  http.request = block('http.request') as unknown as typeof http.request;
  http.get = block('http.get') as unknown as typeof http.get;
  https.request = block('https.request') as unknown as typeof https.request;
  https.get = block('https.get') as unknown as typeof https.get;
});

afterAll(() => {
  globalThis.fetch = original.fetch;
  net.Socket.prototype.connect = original.connect;
  dns.lookup = original.lookup;
  http.request = original.httpRequest;
  http.get = original.httpGet;
  https.request = original.httpsRequest;
  https.get = original.httpsGet;
});

describe('dynamic offline check', () => {
  it('the demo pipeline renders without touching the network', async () => {
    const out = join(tmpDir(), 'out');
    expect(await main(['--demo', '--out', out], quietIo())).toBe(0);
    expect(pngInfo(readFileSync(join(out, 'receipt.png'))).isPng).toBe(true);
    expect(attempts).toEqual([]);
  });

  it('the transcript pipeline renders without touching the network', async () => {
    const root = tmpDir('br-claude-');
    writeFixtureTree(root);
    const out = join(tmpDir(), 'out');
    expect(await main(['--claude-dir', root, '--out', out], quietIo())).toBe(0);
    expect(pngInfo(readFileSync(join(out, 'activity.png'))).isPng).toBe(true);
    expect(attempts).toEqual([]);
  });

  it('the WASM fallback renders without touching the network', async () => {
    const io = quietIo();
    io.forceWasm = true;
    const out = join(tmpDir(), 'out');
    expect(await main(['--demo', '--out', out], io)).toBe(0);
    expect(attempts).toEqual([]);
  });

  it('the guard itself works', () => {
    expect(() => http.request('http://example.com')).toThrow(/NETWORK ACCESS ATTEMPTED/);
    expect(attempts).toEqual(['http.request']);
  });
});
```

- [ ] **Step 3: Run the tests**

Run: `npx vitest run test/offline-static.test.ts test/offline-dynamic.test.ts`
Expected: PASS (7 tests green). These tests guard existing code, so they pass immediately; to prove they can fail, temporarily add the line `// fetch(` to `src/demo.ts`, re-run, see `no networking code in src/` FAIL naming `src/demo.ts: fetch call`, then remove the line.

- [ ] **Step 4: Check the real thing with an empty network namespace (Linux)**

Run:
```bash
cd /home/alessio/Documents/HackClub/AgentWrapped_AI
npm run build
rm -rf /tmp/br-offline && unshare -rn node dist/cli.mjs --demo --out /tmp/br-offline --no-color > /dev/null; echo "exit=$?"
ls /tmp/br-offline/*.png
```
Expected: `exit=0` and the three PNG paths. If `unshare -rn` fails with `Operation not permitted` (unprivileged user namespaces disabled, e.g. Ubuntu AppArmor), run instead `sudo env "PATH=$PATH" unshare -n node dist/cli.mjs --demo --out /tmp/br-offline --no-color`; if sudo is not available, record that this check runs only in CI (Task 19 `offline` job) and continue.

- [ ] **Step 5: Commit**

```bash
npm run format && npm run lint && npm run typecheck
git add test/offline-static.test.ts test/offline-dynamic.test.ts
git commit -m "Test: Enforce offline behavior statically and at runtime"
```

---

### Task 18: README, SECURITY, LICENSE, REWRITE-GUIDE, demo assets

**Files:**
- Create: `README.md`, `SECURITY.md`, `LICENSE`, `docs/REWRITE-GUIDE.md`, `docs/demo.tape`
- Create: `docs/assets/receipt.png`, `docs/assets/receipt-compact.png`, `docs/assets/activity.png` (and `docs/assets/demo.gif` if VHS is available)

**Interfaces:**
- Consumes: the built `dist/cli.mjs` (Task 16), flag list (Task 15), definitions (Tasks 3-9), persona thresholds (Task 6).
- Produces: documentation only.

- [ ] **Step 1: Generate the demo images**

Run:
```bash
cd /home/alessio/Documents/HackClub/AgentWrapped_AI
npm run build
rm -rf /tmp/br-assets && node dist/cli.mjs --demo --out /tmp/br-assets --no-color > /dev/null
mkdir -p docs/assets
cp /tmp/br-assets/receipt.png /tmp/br-assets/receipt-compact.png /tmp/br-assets/activity.png docs/assets/
ls -l docs/assets
```
Expected: three PNGs in `docs/assets/` (each roughly 100-400 KB). Open each with the Read tool and confirm the `DEMO` stamp and `DEMO DATA` are visible (fake data must never look real).

- [ ] **Step 2: Write `docs/demo.tape` and record the GIF if VHS exists**

`docs/demo.tape`:
```
# Terminal GIF for the README. Run from the repo root after `npm run build`: vhs docs/demo.tape
Output docs/assets/demo.gif
Set FontSize 16
Set Width 1000
Set Height 820
Set TypingSpeed 60ms
Hide
Type "alias burnreceipt='node dist/cli.mjs' && clear"
Enter
Show
Type "burnreceipt --demo --out /tmp/br-gif"
Sleep 500ms
Enter
Sleep 7s
```

Run: `command -v vhs && vhs docs/demo.tape && ls -l docs/assets/demo.gif || echo "vhs not installed: GIF skipped"`
Expected: either `docs/assets/demo.gif` exists, or the message `vhs not installed: GIF skipped`. If skipped, remove the `![Terminal demo](docs/assets/demo.gif)` line from the README in Step 3 and mention the missing GIF in the task report (the author records it later with `vhs docs/demo.tape`).

- [ ] **Step 3: Write `README.md`**

~~~~markdown
# burnreceipt

**Your coding-agent month, itemized as a receipt.** 100% offline: no account, no upload, no LLM calls. Prove it with `--dry-run`.

[![npm](https://img.shields.io/npm/v/burnreceipt)](https://www.npmjs.com/package/burnreceipt)
[![license: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![network: none](https://img.shields.io/badge/network-none-brightgreen)](#verify-it-yourself)
[![CI](https://github.com/AlessioFerrari8/burnreceipt/actions/workflows/ci.yml/badge.svg)](https://github.com/AlessioFerrari8/burnreceipt/actions/workflows/ci.yml)

<p align="center"><img src="docs/assets/receipt-compact.png" width="420" alt="A receipt rendered from --demo data"></p>

![Terminal demo](docs/assets/demo.gif)

## Run it

```sh
npx burnreceipt
```

Needs Node.js 20 or newer ([nodejs.org](https://nodejs.org)). The native Claude Code installer does not install Node, so you may have to add it. Works with Claude Code; not affiliated with Anthropic.

No transcripts at hand? `npx burnreceipt --demo` renders a receipt from fake data.

## What you get

- `receipt.png` (1080x1920), `receipt-compact.png` (1080x1350) and `activity.png` (1080x1350), plus SVGs and a self-contained `report.html`, in `./burnreceipt/`.
- A 60-column summary in the terminal: active time, sessions, tokens by kind, API-equivalent value, top tools, hours of the day, streak.
- `--json`: exactly the numbers on the image, as JSON.
- Deterministic output: the same transcripts always give the same receipt.

## Privacy

| Read | Never read |
|---|---|
| `~/.claude/projects/**/*.jsonl` (subagent files included), only files modified in the period | `.credentials*`, OAuth tokens, any auth file |
| Per line: `type`, `timestamp`, `sessionId`, message id, model, token usage, tool names, the extension and line count of edit inputs, `is_error`, filter flags (`isSidechain`, `isMeta`, ...) | Bash commands and output, tool results, thinking blocks, `cwd`, git branch, file names and paths (only an extension and a hash are kept) |
| Text of your prompts and of the replies: **in memory only**, to measure length and count the fixed words in [`src/vocab.ts`](src/vocab.ts), then discarded | `history.jsonl`, `stats-cache.json`, `settings*.json`, `.env`, anything outside `projects/` |

On the image, in the terminal and in `--json` there are only numbers, tool names, model families, file extensions and word counters: never prompt text, paths, project names, MCP server names, branches or usernames. Project and MCP server names appear only with `--include-names`.

Raw transcripts can contain secrets (command output, `.env` contents). burnreceipt never prints or stores transcript text, and writes only inside `--out`.

`npx` runs code from the internet: read the source (about 1,500 lines of TypeScript), check the provenance on the npm page, or pin a version.

### Verify it yourself

```sh
npx burnreceipt --dry-run                         # lists what it would read; opens nothing
npm install -g burnreceipt
unshare -rn burnreceipt                           # Linux: no network at all, still works
strace -f -e trace=connect burnreceipt --demo     # Linux: no connect() calls
```

On macOS, Little Snitch or LuLu show that no connection is attempted. CI renders the demo inside an empty network namespace on every push.

## Gallery

| Receipt | Compact | Activity |
|---|---|---|
| ![receipt](docs/assets/receipt.png) | ![compact receipt](docs/assets/receipt-compact.png) | ![activity card](docs/assets/activity.png) |

## Options

| Flag | Default | What it does |
|---|---|---|
| `--days <n>` | 30 | last n days |
| `--month <YYYY-MM>` | | a calendar month in your time zone |
| `--all` | | everything still on disk |
| `--json` | | print the numbers as JSON, no images |
| `--demo [--seed <n>]` | | fake data, reads no file |
| `--dry-run` | | list the files that would be read and what is extracted; opens nothing |
| `--list-files` | | list the transcript files with their size |
| `--out <dir>` | `./burnreceipt/` | output folder (created) |
| `--include-names` | off | show project and MCP server names |
| `--plan <usd>` | | your monthly plan price: adds "value / plan" |
| `--prices <file>` | | JSON price table that extends the built-in one |
| `--idle <min>` | 5 | idle gap that is not active time |
| `--tz <iana>` | system | time zone for hours, days, streaks |
| `--claude-dir <path>` | `$CLAUDE_CONFIG_DIR` or `~/.claude` | Claude Code data folder |
| `--no-color` | auto | no colors (`NO_COLOR` works too) |
| `--open` | off | open `receipt.png` when done |

Exit codes: 0 ok, 1 usage or data problem, 2 bug (please report it).

## How the numbers are computed

Numbers marked `~` on the receipt are approximations; here is exactly how each one is made.

- **Active time (~)**: every timestamp of the period on one timeline (subagents included), sorted; gaps of 5 minutes or less are summed, longer gaps count as idle. Parallel sessions are not counted twice. Change the threshold with `--idle`.
- **Sessions**: distinct Claude Code session ids. The longest session is the one with the most active time, not the longest wall-clock span.
- **Tokens**: summed per API message after removing duplicates (Claude Code writes the same message on several lines while streaming; the line with the final output count is kept). Cache reads are shown on their own: they are huge and would make any total meaningless.
- **API-equivalent value (~)**: tokens times the official per-million-token price of each model version on the date printed on the receipt (`src/prices.ts`, source linked inside). It is what the same usage would cost on the API: **not a bill**, and not what a subscription costs. Models missing from the table are reported as "unpriced"; fast mode and regional multipliers are ignored. `--prices file.json` changes prices; `--plan 200` divides the value by your monthly plan price (not prorated to the period length).
- **Prompts you typed (~)**: user messages that are not tool results, not written by Claude Code itself (`isMeta`, slash-command output, task notifications), not from subagents. The median length is shown because a few huge pastes would skew the mean.
- **Lines added/removed (~)**: line counts of Edit, Write, MultiEdit and NotebookEdit inputs. Changes made through Bash (sed, git, generators) are invisible.
- **Habit counters (~)**: a fixed word list only. Prompts that are exactly "continue", "go on", "keep going", "proceed" or "next"; exactly "yes", "y", "ok", "okay", "sure", "do it", "go ahead" or "lgtm"; the words "please" and "thanks"/"thank you"; "you're absolutely right" in replies; interruptions.
- **Rhythm**: hours and days in your time zone (`--tz`). Late-night sessions start between 00:00 and 04:59. The streak counts consecutive days with at least one prompt.
- **Persona**: the first rule that matches: Night Owl (>= 25% of active time after midnight), Conductor (>= 40% of output written by subagents, or one subagent call every 5 prompts), Marathoner (a session with 4 h of active time), Weekend Warrior (>= 40% on weekends), Sprinter (median session under 10 minutes and at least 30 sessions), otherwise Steady Hand.

Claude Code deletes transcripts after `cleanupPeriodDays` (30 days by default), so a month is usually all there is. To keep more history, raise that setting in `~/.claude/settings.json`.

## Supported agents

- Claude Code.
- Planned for v2: Gemini CLI (the adapter interface in `src/types.ts` is ready). Codex and others need format research first.

## Contributing

Issues and pull requests are welcome. `npm test` runs everything on synthetic data; no test ever reads real transcripts. [`docs/REWRITE-GUIDE.md`](docs/REWRITE-GUIDE.md) walks through the code in reading order.

## License

MIT. Fonts: JetBrains Mono and Space Grotesk under the SIL Open Font License (see `fonts/`).

Not affiliated with Anthropic, OpenAI or Spotify. Claude and Claude Code are trademarks of Anthropic.
~~~~

- [ ] **Step 4: Write `SECURITY.md` and `LICENSE`**

`SECURITY.md`:
```markdown
# Security

## Reporting a vulnerability

Please report it privately: https://github.com/AlessioFerrari8/burnreceipt/security/advisories/new
Do not open a public issue. You will get an answer within a week.

## What burnreceipt does, by design

- Reads only `<claude-dir>/projects/**/*.jsonl`; never credentials, settings or history files.
- Opens no network connection (enforced by tests and by a CI job in an empty network namespace).
- Writes only inside the `--out` folder.
- Starts a child process only for `--open` (the system image viewer).
- Never prints or stores transcript text: the images and `--json` hold numbers and fixed labels only.

## Supply chain

- Two runtime dependencies (`@resvg/resvg-js`, `@resvg/resvg-wasm`); everything else is bundled at build time from the lockfile.
- Releases are published from GitHub Actions with npm provenance.
```

`LICENSE`:
```
MIT License

Copyright (c) 2026 Alessio Ferrari

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

- [ ] **Step 5: Write `docs/REWRITE-GUIDE.md` (draft)**

```markdown
# Rewrite guide (draft)

This guide is for rewriting burnreceipt by hand, one file at a time, to learn how it works. The tests are the safety net: rewrite a file, run its test, move on. Keep each file's What/Why header comment.

## Rules of the code

- Pure functions for all computation. I/O only in `src/adapters/`, `src/jsonl.ts`, `src/render/png.ts`, `src/render/all.ts`, `src/output.ts`, `src/open.ts`, `src/cli.ts`.
- No classes, no clever generics; options are plain objects.
- Transcript text never leaves `src/adapters/claude-code.ts`.

## Order

| # | Files | What to understand | Check |
|---|---|---|---|
| 1 | `src/types.ts`, `src/constants.ts` | Event in, Wrapped out: the whole data flow | `npm run typecheck` |
| 2 | `src/jsonl.ts` | splitting bytes on 0x0A, not with readline (U+2028) | `npx vitest run test/jsonl.test.ts` |
| 3 | `src/time.ts`, `src/active-time.ts` | Intl time zones, two-pass local midnight, gap-based time | `npx vitest run test/time.test.ts test/active-time.test.ts` |
| 4 | `src/prices.ts` | normalizing model ids, cost per million tokens | `npx vitest run test/prices.test.ts` |
| 5 | `src/vocab.ts`, `src/format.ts`, `src/persona.ts` | small pure helpers | `npx vitest run test/vocab.test.ts test/format.test.ts test/persona.test.ts` |
| 6 | `test/helpers/fixture.ts` | what a transcript looks like and where the traps are | `npx vitest run test/fixture.test.ts` |
| 7 | `src/adapters/claude-code.ts` | the privacy boundary, streaming duplicates | `npx vitest run test/claude-code.test.ts` |
| 8 | `src/aggregate.ts` | every statistic, determinism | `npx vitest run test/aggregate.test.ts` |
| 9 | `src/demo.ts` | a seeded random generator | `npx vitest run test/demo.test.ts` |
| 10 | `src/render/h.ts`, `theme.ts`, `png.ts` | satori element trees, resvg, the WASM fallback | `npx vitest run test/render-core.test.ts` |
| 11 | `src/render/receipt.ts` | text first (`receiptLines`), drawing second | `npx vitest run test/receipt.test.ts` |
| 12 | `src/render/activity.ts`, `html.ts` | a calendar grid, HTML escaping | `npx vitest run test/activity.test.ts test/html.test.ts` |
| 13 | `src/term.ts` | ANSI colors, a fixed-width box | `npx vitest run test/term.test.ts` |
| 14 | `src/cli.ts`, `errors.ts`, `output.ts`, `open.ts`, `render/all.ts`, `bin.ts` | wiring, exit codes, all-or-nothing writes | `npx vitest run test/cli-args.test.ts test/cli-run.test.ts test/output.test.ts` |
| 15 | `test/offline-*.test.ts` | how "no network" is proven | `npx vitest run test/offline-static.test.ts test/offline-dynamic.test.ts` |

## Traps that cost time

- satori supports flexbox only; set `boxSizing: 'border-box'` on every sized element; blurs above 24 px make resvg very slow.
- `Math.min(...array)` overflows the stack with 100k+ values: loop instead.
- Float sums depend on order: `aggregate` sorts usage by id before summing, so the JSON is byte-identical.
- Node's `readline` splits on U+2028, which appears raw inside JSON strings.
- The same API message appears on several lines while streaming: keep the line with the largest `output_tokens`.

## Exercises

1. Change the idle threshold in `src/constants.ts` and explain which tests fail and why.
2. Add a word to `src/vocab.ts`, with a test.
3. Write a Gemini CLI adapter that implements `AgentAdapter`.
4. Make heatmap levels quantile-based instead of relative to the busiest day.
```

- [ ] **Step 6: Check links and commit**

Run:
```bash
cd /home/alessio/Documents/HackClub/AgentWrapped_AI
for f in docs/assets/receipt.png docs/assets/receipt-compact.png docs/assets/activity.png LICENSE SECURITY.md docs/REWRITE-GUIDE.md src/vocab.ts src/prices.ts src/types.ts; do test -e "$f" && echo "ok $f" || echo "MISSING $f"; done
npx vitest run test/constants.test.ts
```
Expected: every line starts with `ok`; the constants test still passes (README is allowed to contain the app name; only `src/` is checked).

```bash
git add README.md SECURITY.md LICENSE docs/REWRITE-GUIDE.md docs/demo.tape docs/assets/receipt.png docs/assets/receipt-compact.png docs/assets/activity.png
git commit -m "Docs: Add README, security policy, rewrite guide and demo images"
```
If `docs/assets/demo.gif` was recorded, add it to the same `git add`.

---

### Task 19: Release prep (CI, release workflow, package metadata)

Prepares M5 without publishing anything: no `npm publish`, no `git push`, no tags.

**Files:**
- Create: `.github/workflows/ci.yml`, `.github/workflows/release.yml`, `.github/ISSUE_TEMPLATE/bug_report.md`
- Modify: `package.json` (metadata, `prepublishOnly`)

**Interfaces:**
- Consumes: npm scripts from Task 1, `dist/cli.mjs` from Task 16.
- Produces: CI definitions; a package that `npm pack` turns into a working tarball.

- [ ] **Step 1: Add package metadata**

Run:
```bash
cd /home/alessio/Documents/HackClub/AgentWrapped_AI
npm pkg set repository.type=git repository.url=git+https://github.com/AlessioFerrari8/burnreceipt.git
npm pkg set homepage=https://github.com/AlessioFerrari8/burnreceipt#readme bugs.url=https://github.com/AlessioFerrari8/burnreceipt/issues
npm pkg set author="Alessio Ferrari"
npm pkg set 'keywords[]=claude-code' 'keywords[]=ai-agent' 'keywords[]=usage' 'keywords[]=receipt' 'keywords[]=offline'
npm pkg set scripts.prepublishOnly="npm run lint && npm run typecheck && npm test && npm run build"
npm pkg get name version bin files engines dependencies keywords
```
Expected: `name` `burnreceipt`, `version` `0.1.0`, `bin` `{ "burnreceipt": "dist/cli.mjs" }`, `files` `["dist","fonts","LICENSE","README.md"]`, `engines` `{ "node": ">=20" }`, `dependencies` with exactly `@resvg/resvg-js` and `@resvg/resvg-wasm`, and the five keywords.

- [ ] **Step 2: Write `.github/workflows/ci.yml`**

```yaml
name: CI

on:
  push:
    branches: [main]
  pull_request:

permissions:
  contents: read

jobs:
  test:
    name: test (${{ matrix.os }}, node ${{ matrix.node }})
    strategy:
      fail-fast: false
      matrix:
        os: [ubuntu-latest, macos-14, windows-latest]
        node: [20, 22, 24]
    runs-on: ${{ matrix.os }}
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: ${{ matrix.node }}
          cache: npm
      - run: npm ci
      - run: npm run lint
      - run: npm run typecheck
      - run: npm test
      - run: npm run build
      - run: node dist/cli.mjs --demo --out demo-out --no-color
      - run: node -e "for (const f of ['receipt', 'receipt-compact', 'activity']) require('node:fs').statSync('demo-out/' + f + '.png')"

  alpine:
    name: alpine (musl resvg binding)
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      # Run inside the container with docker directly: JavaScript actions cannot run on musl.
      - run: >-
          docker run --rm -v "$PWD":/w -w /w node:22-alpine sh -c
          "npm ci && npm run build && node dist/cli.mjs --demo --out /tmp/o --no-color && ls -l /tmp/o/receipt.png /tmp/o/receipt-compact.png /tmp/o/activity.png"

  offline:
    name: offline (empty network namespace)
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: npm
      - run: npm ci && npm run build
      # unshare -n starts the process in a network namespace with no interfaces: any connection fails.
      - run: sudo env "PATH=$PATH" unshare -n node dist/cli.mjs --demo --out /tmp/o --no-color
      - run: ls -l /tmp/o/receipt.png /tmp/o/receipt-compact.png /tmp/o/activity.png
```

- [ ] **Step 3: Write `.github/workflows/release.yml` and the issue template**

`.github/workflows/release.yml`:
```yaml
name: Release

on:
  push:
    tags: ['v*']

permissions:
  contents: read
  id-token: write # npm trusted publishing (OIDC) and provenance

jobs:
  publish:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
          registry-url: https://registry.npmjs.org
      # Trusted publishing needs npm >= 11.5.1; Node 22 ships npm 10.
      - run: npm install -g npm@latest
      - run: npm ci
      - run: npm publish --provenance --access public
```
(`prepublishOnly` runs lint, typecheck, tests and build before the publish. The package must already exist on npm with trusted publishing configured for this workflow: that is a manual step for the author, see spec §13.)

`.github/ISSUE_TEMPLATE/bug_report.md`:
```markdown
---
name: Bug report
about: Something is wrong or crashes
labels: bug
---

**What happened**

**What you expected**

**Command you ran** (e.g. `npx burnreceipt --days 30`)

**Output of `npx burnreceipt --version` and `node --version`, and your OS**

**If it is about numbers:** paste the output of `--json` only if you are comfortable sharing it (it contains no prompt text, paths or project names unless you used `--include-names`). Never paste transcript files.
```

- [ ] **Step 4: Validate the workflow files**

Run:
```bash
cd /home/alessio/Documents/HackClub/AgentWrapped_AI
python3 -c 'import sys, yaml; [yaml.safe_load(open(f)) for f in sys.argv[1:]]; print("yaml ok")' .github/workflows/ci.yml .github/workflows/release.yml
```
Expected: `yaml ok`. If PyYAML is missing (`ModuleNotFoundError: No module named 'yaml'`), run `python3 -m pip install --user pyyaml` and retry; if pip is unavailable, run `npx --yes yaml-lint .github/workflows/ci.yml .github/workflows/release.yml` (expected output mentions both files as valid).

- [ ] **Step 5: Check the package contents and run the tarball locally**

Run:
```bash
cd /home/alessio/Documents/HackClub/AgentWrapped_AI
npm run build
npm pack --dry-run 2>&1 | grep -E 'Tarball Contents|dist/|fonts/|LICENSE|README|package.json|src/|test/'
npm pack
TMP=$(mktemp -d) && cd "$TMP" && npm init -y > /dev/null && npm install /home/alessio/Documents/HackClub/AgentWrapped_AI/burnreceipt-0.1.0.tgz > /dev/null
npx --no-install burnreceipt --version
npx --no-install burnreceipt --demo --out ./o --no-color > /dev/null; echo "exit=$?"; ls o
cd /home/alessio/Documents/HackClub/AgentWrapped_AI && rm burnreceipt-0.1.0.tgz
```
Expected: the dry-run lists `dist/cli.mjs`, the five `fonts/` files, `LICENSE`, `README.md`, `package.json` and nothing under `src/` or `test/`; the installed package prints `0.1.0`; the demo run prints `exit=0` and lists the 7 output files.

- [ ] **Step 6: Re-check the name (read-only, nothing is published)**

Run:
```bash
curl -s -o /dev/null -w 'npm %{http_code}\n' https://registry.npmjs.org/burnreceipt
curl -s -o /dev/null -w 'pypi %{http_code}\n' https://pypi.org/pypi/burnreceipt/json
gh api 'search/repositories?q=burnreceipt+in:name' --jq '"github repos: \(.total_count)"' || echo "gh not available"
```
Expected: `npm 404` and `pypi 404` (name still free) and a small GitHub count. If npm answers `200`, stop and report it: the name was taken and `APP_NAME` must change (spec §3). Do not run `npm publish` in any form other than the CI workflow.

- [ ] **Step 7: Commit**

```bash
git add package.json .github/workflows/ci.yml .github/workflows/release.yml .github/ISSUE_TEMPLATE/bug_report.md
git commit -m "Chore: Add CI, release workflow and package metadata"
```

---

### Task 20: Whole-repo verification

**Files:** none created or modified (fixes found here go into a new commit on the file that owns the bug, with a regression test, `Fix: ...`).

**Interfaces:**
- Consumes: everything.
- Produces: a verification report (in the task report, not a file).

- [ ] **Step 1: Clean install, lint, typecheck, test, build**

Run:
```bash
cd /home/alessio/Documents/HackClub/AgentWrapped_AI
rm -rf node_modules dist && npm ci
npm run lint && npm run typecheck && npm test && npm run build
```
Expected: `npm ci` exit 0; biome reports no errors; `tsc` prints nothing; vitest shows every test file passed and `0 failed`; tsup prints `Build success` and creates `dist/cli.mjs`.

- [ ] **Step 2: Run the bundled CLI in demo mode and check the PNGs**

Run:
```bash
rm -rf /tmp/x && node dist/cli.mjs --demo --out /tmp/x; echo "exit=$?"
ls -l /tmp/x
node -e "
const fs = require('node:fs');
for (const f of ['receipt.png', 'receipt-compact.png', 'activity.png']) {
  const b = fs.readFileSync('/tmp/x/' + f);
  console.log(f, b.readUInt32BE(16) + 'x' + b.readUInt32BE(20), b.length + ' bytes');
}"
```
Expected: the terminal box, `Written:` with 7 paths, `exit=0`; then:
```
receipt.png 1080x1920 <N> bytes
receipt-compact.png 1080x1350 <N> bytes
activity.png 1080x1350 <N> bytes
```
with every `<N>` above 50000.

- [ ] **Step 3: Look at the images**

Open `/tmp/x/receipt.png`, `/tmp/x/receipt-compact.png` and `/tmp/x/activity.png` with the Read tool. Checklist (all must hold):
- dark violet gradient background, cream paper with zig-zag edges, black monospace text inside the paper;
- `B U R N R E C E I P T` header, `CASHIER ... DEMO DATA`, and a red diagonal `DEMO` stamp;
- red `TOTAL` with a dollar amount, a barcode, `prices as of ... (approx.)`, `API-equivalent estimate, not a bill`, `Not affiliated with Anthropic.`;
- footer `burnreceipt` left and `npx burnreceipt` right, fully visible (nothing clipped at the bottom);
- activity card: streak hero, heatmap with Monday-first columns, 24 hour bars with one highlighted, caption, footer;
- no emoji, no tofu boxes, no text overflowing the paper.

- [ ] **Step 4: Run the remaining CLI paths on synthetic data only**

Run:
```bash
cat > /tmp/br-fixture.mts <<'EOF'
import { writeFixtureTree } from '/home/alessio/Documents/HackClub/AgentWrapped_AI/test/helpers/fixture';
writeFixtureTree('/tmp/br-fixture');
EOF
rm -rf /tmp/br-fixture && npx --yes tsx /tmp/br-fixture.mts
node dist/cli.mjs --json --claude-dir /tmp/br-fixture --days 3650 | node -e "const w = JSON.parse(require('node:fs').readFileSync(0, 'utf8')); console.log(w.tokens.output, w.sessions.count, w.cost.unpricedTokens)"
node dist/cli.mjs --dry-run --claude-dir /tmp/br-fixture | head -3
node dist/cli.mjs --claude-dir /tmp/br-empty-$$; echo "exit=$?"
node dist/cli.mjs --days 7 --month 2026-09; echo "exit=$?"
```
Expected: the JSON line prints `2849 3 55` (with `--days 3650` the old `s3` session, 999 output tokens, is inside the period: 1850 + 999 = 2849, 3 sessions); `--dry-run` prints `Dry run: no file was opened...` and file lines; the empty dir prints `error: No Claude Code transcripts found ...` and `exit=1`; the conflicting flags print `error: Use only one of --days, --month, --all.` and `exit=1`.

- [ ] **Step 5: Offline run in an empty network namespace**

Run:
```bash
rm -rf /tmp/x-offline && unshare -rn node dist/cli.mjs --demo --out /tmp/x-offline --no-color > /dev/null; echo "exit=$?"; ls /tmp/x-offline/*.png
```
Expected: `exit=0` and three PNG paths. If `unshare -rn` is not permitted, use `sudo env "PATH=$PATH" unshare -n ...`; if neither is possible, say so in the report (the CI `offline` job covers it).

- [ ] **Step 6: Repository hygiene**

Run:
```bash
grep -rli burnreceipt src | grep -v constants.ts || echo "name only in constants.ts"
git log --format=%B | grep -iE 'co-authored-by|generated with|noreply@anthropic' || echo "no AI attribution in history"
git status --short
cat src/*.ts src/*/*.ts | wc -l
```
Expected: `name only in constants.ts`; `no AI attribution in history`; `git status --short` prints nothing (clean tree); the source line count is reported (spec goal: under 1500 lines; if above, list the largest files in the report, do not refactor here).

- [ ] **Step 7: Author-only step (not for agents): real-month sanity check**

Listed for completeness; agents must skip it because it reads private transcripts. The author runs `node dist/cli.mjs --json` on their own machine and compares the cost with the sum of the last `cost-state.totalCostUSD` per session (spec §7.1, expected gap 1-10%) and the token totals with `/stats` in Claude Code.

---

## Spec coverage (self-review)

| Spec section | Where |
|---|---|
| §1 offline, `--dry-run`, `--json`, < 10 s | Tasks 2 (streaming), 16 (lazy render, modes), 17 (offline) |
| §3 name in one constant | Task 1 (`constants.ts` + grep test), Task 19 (name re-check) |
| §4 stack, bundle, 4 deps, no emoji, `loadAdditionalAsset` | Tasks 1, 11, 16 (tsup) — D6 for the deps split |
| §5 architecture, readability rules, adapter interface | Tasks 1 (types), 8 (adapter), file headers everywhere |
| §6 data model | Task 1 (with D3/D4/D5 changes), Task 9 |
| §7 statistics 1-12, §7.1 prices, §7.2 persona | Tasks 3, 4, 5, 6, 8, 9 |
| §8 three cards, palette, fonts, receipt content, compact, activity, report.html | Tasks 11, 12, 13, 16 (`render/all.ts`) |
| §9 CLI flags, exit codes, terminal summary, OSC 8 | Tasks 14, 15, 16 |
| §10 privacy table, allowlist, offline tests | Tasks 8, 9, 16, 17, 18 (README), 19 (CI job) |
| §11 tests, fixture generator, smoke render, CI matrix + Alpine + unshare | Tasks 7, 11-13, 17, 19 |
| §12 errors and edge cases | Tasks 2, 8, 9, 15, 16 (all rows; file-growth via `size` cap, oversize lines, permission errors via `collectEvents`) |
| §13 package.json, release workflow, README order, SECURITY, issue template | Tasks 18, 19 (publishing itself is out of scope here) |
| §14 launch plan | not a code task |
| §16 milestones | M1 = Tasks 1-10, M2 = 11-13, M3 = 14-17, M4 = 18, M5 prep = 19, final check = 20 |

Not implemented on purpose (spec "fuori scope v1" or excluded by the plan brief): other agents, inline terminal image preview, standalone binary, reading `stats-cache.json`/`history.jsonl`, `structuredPatch` (D8), actual `npm publish` / GitHub push.

