# 01 - Claude Code transcript format (empirical research)

Source: real data in `~/.claude/projects` on the dev machine (Claude Code `2.1.187`..`2.1.296`). All numbers are anonymized aggregates; no message text or paths were copied. Format is undocumented/internal and evolves fast, so the parser must be tolerant (ignore unknown keys/types).

## 1. Layout and scale

- `~/.claude/projects/<encoded-cwd>/<sessionId>.jsonl` - one file per session (571/577 files hold exactly one `sessionId`; 6 hold none).
- Folder name = session's starting `cwd` with every char not in `[A-Za-z0-9]` replaced by `-` (verified 118/118 main files). Lossy, so never decode it: read `cwd` from the lines.
- Subagents: `<encoded-cwd>/<sessionId>/subagents/agent-<agentId>.jsonl` and `.../subagents/workflows/wf_<id>/agent-*.jsonl` + `journal.jsonl` (lines of type `started`/`result`/`failed`/`launched`, keys `key,agentId,label,phase`/`result`). Lines inside have `isSidechain:true` and `agentId`.
- Other files under projects: `<dir>/memory/MEMORY.md`, `*.md`, tool-result spill-over `.txt` (`tool-results/`), `.json` workflow state. Ignore all but `*.jsonl`.
- Siblings in `~/.claude`: `history.jsonl` (keys `display,pastedContents,timestamp(ms int),project,sessionId`: one line per typed prompt, 2112 lines), `stats-cache.json` (Claude's own aggregates: `dailyActivity,dailyModelTokens,modelUsage,totalSessions,totalMessages,longestSession,hourCounts,firstSessionDate`; stale, `lastComputedDate` was 2 days old), `sessions/`, `file-history/`, `todos/` (absent here).
- Scale on this machine: 11 project dirs, 577 `.jsonl` files (118 main + 459 subagent), 622 MB, 111.7k lines, largest file 14.4 MB, median session wall span ~17 min, longest 40.7 h. File mtimes start 2026-09-02 but events go back to 2026-08-11, so older files are rotated (Claude Code deletes transcripts after `cleanupPeriodDays`, default ~30 days, unset here). Consequence: a "year in review" is only possible for users who raised the retention; `stats-cache.json` / `history.jsonl` outlive transcripts.
- Timestamps: ISO-8601 UTC, always 24 chars ending `Z` (`...:ss.mmmZ`, 94,936/94,936). Convert to local TZ for hour/day stats.

## 2. Line schema

Every line is a standalone JSON object with a top-level `type`. Counts over all files:

| type | n | keys beyond common | use |
|---|---|---|---|
| assistant | 38595 | `message{id,model,role,content[],usage,stop_reason,stop_sequence,stop_details,container,context_management,diagnostics,input_transformations}`, `requestId`, `agentId`, `effort`, `perTurnEffort`, `thinkingDurationMs`, `isApiErrorMessage`, `error`, `apiErrorStatus`, `attributionSkill/Plugin/Agent/McpServer/McpTool`, `requestedModel`, `advisorModel` | tokens, tools, models |
| user | 23487 | `message{role,content}`, `promptId`, `origin{kind}`, `isMeta`, `toolUseResult`, `sourceToolAssistantUUID`, `permissionMode`, `permissionDecision`, `toolDenialKind`, `imagePasteIds`, `isCompactSummary`, `interruptedMessageId`, `agentId` | prompts, tool results |
| attachment | 29524 | `attachment{type,...}` (env, skill_listing, hook_success, queued_command, edited_text_file, total_tokens_reminder, ...) | mostly noise; harness injections |
| system | 1063 | `subtype` (`turn_duration`, `away_summary`, `stop_hook_summary`, `local_command`, `informational`, `bridge_status`, `api_error`, `compact_boundary`), `durationMs`, `messageCount`, `compactMetadata`, `logicalParentUuid` | turn timing, compaction |
| cost-state | 224 | `sessionId,totalCostUSD,totalAPIDuration,totalToolDuration,totalLinesAdded,totalLinesRemoved,totalDuration,startTime,modelUsage{model:{inputTokens,outputTokens,thinkingTokens,cacheReadInputTokens,cacheCreationInputTokens,webSearchRequests,costUSD}},hasUnknownModelCost` | cross-check; emitted ~2 per session (cumulative, take last) |
| queue-operation | 2037 | `operation,content,reason,commandUuid` | queued prompts, ignore |
| last-prompt, mode, permission-mode, atis-latch, ai-title, bridge-session, pr-link, file-history-snapshot/delta | small | `aiTitle`, `prNumber/prUrl`, `permissionMode`, ... | metadata (ai-title = session title, pr-link = PRs created) |

Common keys on user/assistant/attachment/system: `uuid, parentUuid, isSidechain, timestamp, sessionId, cwd, gitBranch, version, entrypoint (cli|sdk-cli|claude-desktop), userType (always external)`. `session_id` (snake) also appears on some lines, ignore. Non-message types (`last-prompt`, `mode`, ...) have no timestamp; do not require one.

### message / content blocks
- assistant `content` is always a list. Block types: `thinking` (12129), `tool_use` (21228), `text` (5262). User `content` is a string (2113) or list with `tool_result` (21223), `text` (166), `image` (35).
- `tool_use`: `{type,id,name,input}`. Observed inputs: Bash `command,description,timeout,run_in_background`; Read `file_path,offset,limit`; Edit `file_path,old_string,new_string,replace_all`; Write `file_path,content`; Agent (Task) `description,prompt,subagent_type,model,run_in_background,isolation`; WebFetch `url,prompt`; WebSearch `query`. Grep/Glob/TodoWrite/MultiEdit/NotebookEdit did not occur on this machine (user mostly shells out) but exist in Claude Code; the subagent tool is named `Agent` in recent versions and `Task` in older ones: accept both. MCP tools: `mcp__<server>__<tool>` (server may itself contain `__`-free plugin prefix like `plugin_<p>_<p>`, `claude_ai_<X>`).
- `tool_result`: `{type,tool_use_id,content(str|list),is_error?}`. Error = `is_error:true` (587 of 21223 incl. sidechains); Bash errors start with `Exit code N`; harness refusals are wrapped in `<tool_use_error>`; user denial is a text starting "The user doesn't want...". Top-level `toolUseResult` on the user line is a tool-specific object (Bash: `stdout,stderr,interrupted,isImage,returnCodeInterpretation`; Edit/Write: `filePath,structuredPatch,originalFile,userModified`; Agent: `agentId,status,isAsync,resolvedModel`; Read: `file`); it may also be a string, list or null.
- `usage` (in `message.usage`, assistant only): `input_tokens, output_tokens, cache_creation_input_tokens, cache_read_input_tokens, cache_creation{ephemeral_5m_input_tokens,ephemeral_1h_input_tokens}, service_tier, inference_geo`; newer versions add `speed, iterations, server_tool_use{web_search_requests,web_fetch_requests}, output_tokens_details{thinking_tokens}, fallback_credit`. Models seen: claude-opus-5-5, claude-opus-5, claude-sonnet-5-5, claude-sonnet-5, claude-haiku-4-5-20251001, claude-fable-5-1, `<synthetic>`.
- `permissionDecision` on user lines: `{decision: accept|reject, source: config|user_temporary, reasonType: classifier|mode|other}`; `toolDenialKind`: `automode-blocked, user-rejected, automode-unavailable, permission-rule`.
- `isMeta` (1123 user lines) = harness-generated; `isCompactSummary` (1 line) = compaction summary as a user message; `origin.kind`: `human`, `peer` (subagent messaging), `task-notification`, `auto-continuation`.

## 3. Pitfalls (verified)

1. **Assistant messages are duplicated by streaming.** 38,611 assistant lines but only ~19,820 unique `message.id`; 14,360 ids appear 2-11 times, **one content block per line** (parallel tool_use calls = several lines with same id and same `requestId`). Within a group `usage` may differ across lines (the early lines carry a partial `output_tokens`); the **last line has the max `output_tokens`** (14360/14360) and input/cache fields are identical in all lines. Dedup rule: key by `message.id` (fall back to `requestId`), keep the last/max usage. Naive summing gave 20.7M output / 5.59G cache-read vs correct 11.7M / 2.97G (output x1.8, cache x1.9 inflated). Content blocks (tool_use ids, text) must also be deduped by `tool_use.id` across lines. Duplicates never span files (0 cross-file ids).
2. **Validation against Claude's own `cost-state`**: after dedup, per-model output / cache-create / cache-read tokens agree with `modelUsage` within roughly 1-10% (input_tokens is lower than cost-state, which also counts unrecorded calls such as haiku side queries/classifier). So dedup is correct and absolute reconciliation is only approximate.
3. **Synthetic / error lines**: 75 assistant lines with model `<synthetic>`, all-zero usage, `isApiErrorMessage:true`, `error` in {rate_limit(429) 62, server_error 12, authentication_failed(401) 1}. Exclude from model/token stats, count as API errors.
4. **Sidechains**: 24,069 assistant lines are in `subagents/` files (isSidechain true); they are real billed API calls with distinct ids, so **include them in tokens/cost**, but exclude from user-prompt counts, "turns" and tool-call-by-user stats unless labelled as subagent work. User lines inside sidechains are the parent's prompt, not human input.
5. **Human prompt detection**: `type=user`, `!isSidechain`, `!isMeta`, content is a string or list with only text/image (no `tool_result`), `origin.kind` is `human` or absent, and text does not start with harness markup (`<task-notification>`, `<local-command-*>`, `<command-name>`, `<bash-input>`, `[Request interrupted`). Result: 543 prompts (mean 282 chars, median 58 - heavy tail, report median). `history.jsonl` is an alternative (2112 lines, includes slash commands, survives rotation).
6. **Interruptions**: user text beginning `[Request interrupted by user]` (7) / `...for tool use` (5); `toolUseResult.interrupted` was never true here. Treat as APPROXIMATE.
7. **Line order**: 2,167 of ~95k timestamped lines are earlier than their predecessor (parallel streams); sort events before gap analysis.
8. **Compaction**: only 1 `compact_boundary` system line and 1 `isCompactSummary` user line locally; do not count as prompt. Older versions used a `summary` type (not seen here).
9. **Schema drift**: 24 versions in range; keys such as `usage.speed/iterations`, `effort`, `attribution*`, `wireToolInputs` appear only in newer versions; `Task`->`Agent` rename; `__unparsedToolInput` in 5 Read inputs (malformed input). Treat every field as optional.
10. **Node `readline` bug**: it splits on U+2028/2029, which occur raw inside JSON strings: 14 of ~111k lines failed to parse (4 files). Split on `\n` only (Python: open in `'rb'`).
11. **Live files**: the active session's file grows during the scan and may end with a partial line; tolerate a truncated last line.
12. `cwd` changes mid-session (up to 15 distinct per file): project = the folder (or git root), not per-line cwd.

## 4. Statistics feasibility

| Statistic | Verdict | How / note |
|---|---|---|
| Sessions | RELIABLE | distinct `sessionId` in main files (118 here; stats-cache says 130 over a longer window) |
| Active time | APPROXIMATE | union of timestamps per session (all main+subagent events), sum gaps <= T. Measured: T=2m 53.9 h, **5m 70.6 h**, 10m 77.9 h, 30m 87.2 h; wall-span sum 252.6 h; sum of `turn_duration` 99.3 h (overlaps with background agents). Gap percentiles p50 0.4 s, p95 9 s, p99 47 s, p99.9 428 s. Recommend T=5 min, document it, make configurable; also show "wall-clock" separately |
| Tokens by kind and model | RELIABLE | dedup by `message.id` (see 3.1), group by `message.model`, skip `<synthetic>`; split cache creation 5m/1h from `cache_creation.*` |
| Estimated cost | APPROXIMATE | price table (per MTok in/out/cache-write 5m/1h/cache-read) per model family, user-overridable, bundled snapshot dated; `cost-state.totalCostUSD` (sum of last per session = $1552 here) is an authoritative-ish cross-check when present (110/118 sessions). Unknown models -> "unpriced" |
| Tool usage ranking | RELIABLE | dedup `tool_use.id`; group MCP by `name.split('__')[1]` |
| MCP servers | RELIABLE | prefix of `mcp__<server>__<tool>`; `attributionMcpServer` also exists |
| Subagent invocations | RELIABLE | `tool_use.name in {Agent,Task}` (375 here), or count distinct `agentId`; type from `input.subagent_type`, model from `input.model` |
| Edits / lines changed / files | APPROXIMATE | Edit/Write inputs: lines added/removed from `new_string/old_string/content` newline counts (158k+/9.4k-); more precise from `toolUseResult.structuredPatch` hunks; includes failed edits unless tied to non-error result; Bash-made changes (sed, git, generators) invisible. `cost-state.totalLinesAdded` is a cross-check (132k) |
| Languages | APPROXIMATE | extension of `file_path` in Edit/Write (ts, java, html, md, py, css, rs ...) plus Read; extension-to-language map; skip docs/config via option |
| Busiest hour / weekday / streak | RELIABLE | local-TZ of human prompt timestamps (34 active days, longest streak 32 here) |
| Longest session | RELIABLE (def. needed) | longest active time (gap-based) not wall span (a 40 h wall span is mostly idle) |
| Projects ranking | RELIABLE | group by encoded folder / git root; hash or alias to anonymize |
| User prompt count / avg length | APPROXIMATE | rule in 3.5; length in chars only, never store text |
| Errors rate | RELIABLE | `is_error` / tool_result count, by tool (Bash 163 of 14k) |
| Interruptions | APPROXIMATE | marker texts above; flag unreliable |
| Permission denials | APPROXIMATE | `toolDenialKind` (29) + `permissionDecision.decision=reject` (2); only present in newer versions/auto-mode |
| API errors / rate limits | RELIABLE | synthetic assistant lines with `error` + `apiErrorStatus` |
| Thinking time | APPROXIMATE | `thinkingDurationMs` (3289 lines) and `thinking_tokens`; newer versions only |
| Git branches, PRs | RELIABLE | `gitBranch`, `pr-link` lines |
| Lines of code written by the model vs kept | NOT POSSIBLE | no final-state diff |
| Time saved / quality / "correctness" | NOT POSSIBLE | not in data |
| Real money paid (subscription) | NOT POSSIBLE | API-equivalent cost only |
| History older than retention | NOT POSSIBLE | transcripts are deleted; `stats-cache.json` is the only fallback and is sparse |

## 5. Other agents (local accessibility)

| Agent | Local on this machine | Format (high level) |
|---|---|---|
| Gemini CLI | `~/.gemini/tmp/<projectHash>/chats/session-*.json` (+ `logs.json`) | one JSON doc per session: `sessionId, projectHash, startTime, lastUpdated, messages[]`; message keys `id,timestamp,type,content,thoughts,model,toolCalls,tokens{input,output,cached,thoughts,tool,total}`. Per-message token counts: statistics easy |
| Codex CLI | `~/.codex` exists but only SQLite (`state_5.sqlite`, `logs_2.sqlite`), no session JSONL here | public docs/blogs (third-party, not official): `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl` with envelope `{timestamp,type,payload}`, types `session_meta, turn_context, response_item, event_msg`; tokens as cumulative `event_msg` `token_count` (diff needed); some versions compress to `.jsonl.zst`. Format varies by version; verify against real files |
| OpenCode | `~/.local/share/opencode/opencode.db` (SQLite) + logs | SQLite, needs a sqlite dependency |
| Cursor | not installed | state in SQLite (`state.vscdb`), usage mostly server-side; poor fit |

Conclusion: v1 = Claude Code only, behind an adapter interface that emits a normalized event stream (`{ts, session, project, model, usage, tool, kind}`); Gemini (JSON) is the cheapest second adapter, Codex/OpenCode need format verification and SQLite.

## 6. Parsing performance (12-core machine, 622 MB, 111.7k lines)

| Method | Time | Peak RSS |
|---|---|---|
| Python `json.loads` per line, binary read | ~3.3 s | ~15 MB |
| Node, manual `\n` split of utf8 stream + `JSON.parse` | ~6.3-7.3 s | ~235-275 MB |
| Node `readline` + `JSON.parse` | ~5.9 s | ~257 MB, **14 parse failures (U+2028)** |
| Node + string-prefilter by `"type":"..."` | ~6.3 s (no gain) | ~275 MB |

Throughput ~90-190 MB/s, linear; a 5 GB history is ~1 min in Node. Recommendation: stream per file with a `\n`-only splitter operating on Buffers (find 0x0A, decode per line) to avoid string concat overhead and the readline bug; keep only small aggregates in memory (Map of message.id -> usage, ~20k entries per 600 MB, trivial); process files in a worker pool (`worker_threads`) for multi-GB; optionally cache per-file aggregates keyed by (path, size, mtime) so reruns are incremental; skip files whose mtime precedes the requested period. Skipping `attachment`/`file-history-*` lines before parse via cheap byte prefix check is possible but showed no measurable gain.

## Recommendations for the spec

- v1 is Claude Code only; define an `AgentAdapter` that yields normalized events; Gemini JSON as the proof second adapter.
- Parse tolerantly: every field optional, unknown types ignored, truncated last line skipped, `\n`-only splitting (never Node readline).
- Token accounting: dedup assistant lines by `message.id`, keep the max-output line; exclude `<synthetic>`; include subagent files.
- Cost: bundled, dated, user-overridable price table; label as "API-equivalent estimate"; cross-check with `cost-state` when available.
- Active time: gap-based, default 5 min idle threshold over sorted events per session, configurable; display wall-clock separately; longest session by active time.
- Human prompts: use the explicit rule in section 3.5; store only counts and lengths; never read or emit text.
- Normalize tool names (`Task`==`Agent`), group `mcp__server__tool` by server; tolerate absence of Grep/Glob/Todo.
- Anonymize projects by default (hash/alias or user-chosen allowlist); render image from aggregates only, nothing leaves the machine.
- Make the period selectable (default "all available") and warn when transcript retention (~30 days default) limits the data; optionally merge `stats-cache.json`/`history.jsonl`.
- Use local timezone for hour/weekday/streak; timestamps are UTC `Z`.

## Open questions

- Exact meaning/retention of `cleanupPeriodDays` across versions and whether to read `stats-cache.json` for older periods.
- Is `message.id` always unique across resumed/forked sessions (no cross-file duplicates seen here, but `--resume` on other versions may copy history)?
- Pricing for new model ids (e.g. `claude-fable-5-1`, `haiku-5-5` appears only in cost-state) and 1h vs 5m cache write rates, plus `speed`/fast-mode multipliers.
- Why `cost-state` input_tokens exceed transcript totals (unrecorded side calls?) and how to present the gap.
- Best definition of a "session" for users who resume the same sessionId for days.
- Codex/OpenCode formats need verification against real files (none available locally in JSONL form).
- Grep/Glob/TodoWrite/MultiEdit/NotebookEdit input schemas were not observable locally; confirm on another machine's data.
- How should Windows/macOS paths and `CLAUDE_CONFIG_DIR` overrides be discovered?
