# burnreceipt

**Your coding-agent month, itemized as a receipt, and your year as a wrapped video.** The CLI is 100% offline: no account, no upload, no LLM calls. Prove it with `--dry-run`.

[![Wrapped video demo: click to play the MP4](docs/assets/wrapped-demo.png)](docs/assets/wrapped-demo.mp4)

*The wrapped video, 45 seconds, made with `--demo --year`: sample data, not a real person.*

[![npm](https://img.shields.io/npm/v/burnreceipt-cli)](https://www.npmjs.com/package/burnreceipt-cli)
[![license: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![network: none](https://img.shields.io/badge/network-none-brightgreen)](#verify-it-yourself)
[![CI](https://github.com/AlessioFerrari8/burnreceipt/actions/workflows/ci.yml/badge.svg)](https://github.com/AlessioFerrari8/burnreceipt/actions/workflows/ci.yml)

<p align="center"><img src="docs/assets/receipt-compact.png" width="420" alt="A receipt rendered from --demo data"></p>

![Terminal demo](docs/assets/demo.gif)

## Run it

```sh
npx burnreceipt-cli
```

To work on the code, run it from a clone instead: `npm ci && npm run build && node dist/cli.mjs`.

Needs Node.js 20 or newer ([nodejs.org](https://nodejs.org)). The native Claude Code installer does not install Node, so you may have to add it. Works with Claude Code; not affiliated with Anthropic.

No transcripts at hand? `npx burnreceipt-cli --demo` renders a receipt from fake data.

## Wrapped video (Claude Code skill)

A Claude Code plugin that turns your year (or one month) into a vertical video. In Claude Code, run:

```
/plugin marketplace add AlessioFerrari8/burnreceipt
/plugin install burnreceipt@burnreceipt
```

From a terminal, one line also works: `claude plugin install burnreceipt --marketplace AlessioFerrari8/burnreceipt`.

Then say "make my wrapped" or run `/burnreceipt:wrapped`. Your agent runs `burnreceipt --year` for the numbers, reads a short excerpt of your prompts with `--highlights`, writes the story, and renders a 1080x1920 MP4 with [HyperFrames](https://github.com/heygen-com/hyperframes).

- **Numbers are computed offline; the story is written by your own agent.** The excerpt goes through the model you already use in Claude Code. The skill never saves it to disk, and it never types a number itself: every figure comes from the offline run.
- **To render you need** Node.js 22.19 or newer, Chrome (`npx hyperframes browser ensure` installs it), and FFmpeg with FFprobe. Rendering needs Internet: `npx` downloads HyperFrames 0.10.20 and the video loads GSAP from jsDelivr. burnreceipt itself stays offline.
- The video is silent. Pass your own audio file with `--audio` if you want sound.
- No Chrome or FFmpeg? The skill falls back to the PNG receipt and an HTML preview, and tells you what to install.

## What you get

- `receipt.png` (1080x1920), `receipt-compact.png` (1080x1350) and `activity.png` (1080x1350), plus SVGs and a self-contained `report.html`, in `./burnreceipt/`.
- A 60-column summary in the terminal: active time, sessions, tokens by kind, API-equivalent value, top tools, hours of the day, streak.
- `--json`: exactly the numbers on the image, as JSON.
- Deterministic output: the same transcripts always give the same receipt.

## Privacy

| Read | Never read |
|---|---|
| `~/.claude/projects/**/*.jsonl` (subagent files included), only files modified in the period | `.credentials*`, OAuth tokens, any auth file |
| Per line: `type`, `timestamp`, `sessionId`, message id, model, token usage, tool names, the extension and line count of edit inputs, `is_error`, filter flags (`isSidechain`, `isMeta`, ...), and the last folder of `cwd` when it is the project's own folder (the project name) | Bash commands and output, tool results, thinking blocks, the rest of `cwd`, git branch, file names and paths (only an extension and a hash are kept) |
| Text of your prompts and of the replies: **in memory only**, to measure length and count the fixed words in [`src/vocab.ts`](src/vocab.ts), then discarded | `settings*.json`, `.env`, and any other file outside `projects/` except the two below |

Two more files are read, and only for some periods:

- `history.jsonl` (your prompt history) is never opened by the default run or `--days`. `--month` reads only the timestamps of the days whose transcripts are gone. `--year` reads the timestamp, project folder and session id of each prompt; the prompt text is read only to drop slash commands, then thrown away.
- `stats-cache.json` (the cache behind `/stats`) is read only with `--year`: daily message, session and tool-call counts, tokens per model, the longest session and the date of the first session.

`--highlights` is the one flag that reads the text of your prompts and **prints an excerpt of it** (the first prompts of your top projects and of your busiest day) on stdout, so that your own agent can write the story. Run it by hand to see exactly what the agent gets. Slash commands are skipped everywhere.

On the images, in the terminal and in `--json` there are only numbers, tool names, model families, file extensions and word counters: never prompt text, paths, project names, MCP server names, branches or usernames. Project and MCP server names appear only with `--include-names`, and a project name is only the last folder of its path (a home folder shows as `~`, never as your username). The only output with prompt text is `--highlights`.

Raw transcripts can contain secrets (command output, `.env` contents). burnreceipt never stores transcript text, prints it only with `--highlights`, and writes only inside `--out`.

`npx` runs code from the internet: read the source (about 5,000 lines of TypeScript, comments included), check the provenance on the npm page, or pin a version.

### Verify it yourself

```sh
npx burnreceipt-cli --dry-run                     # lists what it would read; opens nothing
npm install -g burnreceipt-cli                    # installs the burnreceipt command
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
| `--year <YYYY>` | | a calendar year: prompt history + `/stats` cache, hours estimated; with `--json`, `--dry-run` or `--list-files` only (no images) |
| `--all` | | everything still on disk |
| `--json` | | print the numbers as JSON, no images |
| `--demo [--seed <n>]` | | fake data, reads no file |
| `--highlights` | | print an excerpt of your prompts (JSON) for the agent writing the story; needs `--year` or `--month` |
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

### Yearly (`--year`)

A year is more than Claude Code keeps, so `--year` mixes three sources, and every field of `--json` says which one it comes from (`year.sources`).

- **Active hours are an estimate**, and the output says so. The part covered by transcripts is exact. For the days before that, the hours are estimated from `history.jsonl`: the prompts of a session form a burst (a gap longer than `--idle` starts a new one), and each burst gets a short tail for the work after the last prompt. The tail is calibrated on the days that have both sources. Bursts of all sessions are merged, so parallel sessions are not counted twice.
- **Active days, longest streak, busiest day, hours of the day, prompts and projects** come from `history.jsonl`. A project is a folder.
- **Messages, sessions and tool calls** come from the `/stats` cache. Sessions are counted per day.
- **Tokens per model** come from the same cache. **Cost** is the API-equivalent value of the recent transcripts (`year.cost.recentUsd`). When the whole cache falls inside the year, `exactYearUsd` is the value of all of it, at the base price: it covers the days of the cache (`year.coverage.statsCache`), which is the whole year only when the cache starts on 1 January.
- **Data since**: when the sources start after 1 January, the video says "data from ..." with the day the oldest one starts. When the cache starts later than that, the models scene gives its own first day under the tokens and the cost. `year.coverage` has the days each source covers. When the cache stops early, only a warning on stderr says so.
- **Persona**: the first rule that matches: Night Owl (>= 25% of prompts between 00:00 and 04:59), Weekend Warrior (>= 40% on weekends), Streak Machine (a streak of 30 days or more), Polyglot Builder (15 or more projects), Daily Driver (200 or more active days), otherwise Steady Shipper.

Claude Code deletes transcripts after `cleanupPeriodDays` (30 days by default), so a month is usually all there is. To keep more history, raise that setting in `~/.claude/settings.json`.

## Supported agents

- Claude Code.
- Planned for v2: Gemini CLI (the adapter interface in `src/types.ts` is ready). Codex and others need format research first.

## Contributing

Issues and pull requests are welcome. `npm test` runs everything on synthetic data; no test ever reads real transcripts. [`docs/REWRITE-GUIDE.md`](docs/REWRITE-GUIDE.md) walks through the code in reading order.

## License

MIT. Fonts: JetBrains Mono and Space Grotesk under the SIL Open Font License (see `fonts/`).

Not affiliated with Anthropic, OpenAI or Spotify. Claude and Claude Code are trademarks of Anthropic.
