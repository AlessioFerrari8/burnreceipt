# 02 - Landscape, Virality, Privacy, Launch (AgentWrapped)

Research date: 2026-10-11. Star counts come from the GitHub REST API (api.github.com) fetched on 2026-10-11 unless noted. Anything marked "unverified" came from a search snippet or a third-party blog and was not confirmed against a primary source. Reddit could not be fetched, so subreddit rules are partly secondhand.

## 0. Headline findings

1. The "Wrapped for Claude Code" niche is saturated. Search shows dozens of GitHub repos, most with 0-90 stars. None of them broke out.
2. The name `agentwrapped` is taken on npm (v0.1.0-0.1.4, 2026-06-24..26, MIT, maintainer `experience-team` / merge.dev) and backed by a real, funded-looking product at agentwrapped.com, with a hosted leaderboard. `claude-wrapped` is taken on both npm (`caffeinum`, 2025-12-17) and PyPI (v1.0.2). `agent-wrapped` is free on npm and PyPI but has about 15 GitHub repos with similar names.
3. What gets stars is utility plus a number people argue about (cost, tokens), not a pretty card. ccusage has about 19k stars, CodeBurn about 11.4k, tokscale about 5.7k. Every pure "Wrapped" clone is under 100.
4. The nearest direct competitor is Agent Wrapped by Merge (agentwrapped.com): `npx agentwrapped@latest`, 15+ agents, persona, X hashtag #agentwrapped, leaderboard. It uploads "anonymized stats" to a server, which is the main opening for a strictly offline tool.
5. Hitting 25 stars in 3 weeks is realistic with one good HN or Reddit post. 100 needs a differentiated hook plus luck.

## 1. Existing tools

### 1.1 Table

| Tool | Measures | Interface | Install | License | Stars (2026-10-11) | Last activity | Shareable image? |
|---|---|---|---|---|---|---|---|
| [ryoppippi/ccusage](https://github.com/ryoppippi/ccusage) | Tokens and cost per day/week/month/session/5h block from local JSONL. Now also Codex, OpenCode, Gemini CLI | CLI tables, MCP, statusline | `npx ccusage` (also bunx, brew) | "Other"/NOASSERTION per API (README says MIT; verify) | 18,967 | pushed 2026-10-11 (daily). Created 2025-05-29 | No |
| [AgentSeal/codeburn](https://github.com/AgentSeal/codeburn) | Cost by task type (13 categories), model, project, 37 tools; cache hit rate | Ink TUI + macOS menu bar | npm | MIT | 11,384 | 2026-10-11. Created 2026-04-13 | No |
| [junhoyeo/tokscale](https://github.com/junhoyeo/tokscale) | Tokens across many agents plus global leaderboard | CLI/TUI + web leaderboard | npm/bun | MIT | 5,658 | 2026-10-11. Created 2025-12-01 | Leaderboard profile, not a card |
| Claude Code built-in `/stats` | Heatmap (12 weeks), favorite model, longest session, streaks, sessions. Source: [vincentqiao](https://blog.vincentqiao.com/en/posts/claude-code-stats/), [ClaudeLog](https://claudelog.com/faqs/what-is-stats-command-in-claude-code/) | In-app TUI | Built in (v2.0.64+) | Proprietary | n/a | Bug report June 2026 says streaks undercount ([issue](https://claudeissues.com/issue/71549-bug-activity-heatmap-and-streak-counters-do-not-reflect-actual-daily-usage)) | No (screenshot only) |
| Claude Code built-in `/insights` | LLM-written HTML report on about 30 days: project areas, friction, CLAUDE.md suggestions. Sources disagree on whether it calls the API ([vincentqiao](https://blog.vincentqiao.com/en/posts/claude-code-insights/), [mindstudio](https://www.mindstudio.ai/blog/claude-code-insights-command-workflow-audit)). Unverified | In-app, HTML at `~/.claude/usage-data/report.html` | Built in | Proprietary | n/a | HTML page, not a social card |
| [agentwrapped.com](https://agentwrapped.com/) (Merge) | Tokens, hours, top model, persona, 15 agents. Leaderboard of "biggest months by tokens" (71 entries when checked, top 21.4B tokens) | CLI + web recap + leaderboard | `npx agentwrapped@latest` | npm says MIT, no repo link in metadata | closed/unknown (no repo URL) | npm 0.1.4 on 2026-06-26 | Yes (web recap, X sharing) |
| [lukabudik/agent-wrapped](https://github.com/lukabudik/agent-wrapped) | Tokens, API-equivalent $, tools, lines, streaks, peak hour. Claude Code + Codex | CLI to SVG card (3 themes) for GitHub README; optional `publish` with GitHub login | single .mjs from releases (npm not published) | MIT | 0 | pushed 2026-09-11 | Yes (SVG). Redaction on by default, `--json` preview |
| [numman-ali/cc-wrapped](https://github.com/numman-ali/cc-wrapped) | Spotify-Wrapped-style Claude Code summary | CLI | npm | MIT | 87 | pushed 2025-12-26 | Yes (image) |
| [Dylan-Nihilo/claude-code-wrapped](https://github.com/Dylan-Nihilo/claude-code-wrapped) | Wrapped summary | CLI | - | MIT | 22 | 2025-12-27 | likely |
| [The-Money-Company-Limited/claudecodewrapped](https://github.com/The-Money-Company-Limited/claudecodewrapped) | Animated CLI, `--json`, reads `~/.claude/projects` | CLI | - | MIT | 14 | 2025-12-22 | no |
| [natedemoss/Claude-Code-Wrapped-Skill](https://github.com/natedemoss/Claude-Code-Wrapped-Skill) | `/wrapped` skill, slideshow in CLI | Claude Code skill | copy skill | MIT | 10 | 2026-04-29 | no |
| [kschrader/claude-code-wrapped](https://github.com/kschrader/claude-code-wrapped) | Reads `~/.claude/stats-cache.json`: models, heatmap, streaks, peak hour | OpenTUI | - | MIT | 3 | 2025-12-21 | no |
| [miguelrios/2025-compiled](https://github.com/miguelrios/2025-compiled) | Local HTML plus Claude-generated persona and roast (Parcha.ai) | Claude Code slash command | plugin | none | 2 | 2025-12-11 | HTML |
| [tspader/claude-wrapped](https://github.com/tspader/claude-wrapped) | 3D terminal render (WASM raymarcher), global comparison | terminal | - | none | 4 | 2025-12-16 | no |
| [yearincode.xyz](https://yearincode.xyz) / isaadgulzar | Browser report from a `ccusage` JSON, client-side | web | upload JSON | ? | - | Show HN [46401120](https://news.ycombinator.com/item?id=46401120): 3 pts, 1 comment | web card |
| [Rudel](https://app.rudel.ai/wrapped) | 9 "AI coder archetypes" trading cards from 20k+ sessions. Uploads sessions | web | upload | ? | - | Show HN [48009166](https://news.ycombinator.com/item?id=48009166): 5 pts | Yes (cards) |
| Other tiny `agent-wrapped` variants (geartbuilds, mallikharjun073, lfgcampos, nitrimandylis, vellum-ai, haoxing-du "unusual behaviors", ysr666 "funniest moments/catchphrases") | Various | CLI | npx / scoped | MIT | 0-2 each | 2026-06..10 | mostly cards |
| Codex-side: [cxstat](https://pypi.org/project/cxstat/), clidash (Go), Grafana/Coralogix OTel dashboards, Gemini CLI built-in `/stats` | Token/cost per session | CLI/dashboards | pip/go | varies | small | - | No |
| Cursor "Year in Code" | Days active, tokens, streak, "top 1%" ([forum post](https://forum.cursor.com/t/i-didnt-know-this/147065)) | Vendor web | built in | proprietary | n/a | Dec 2025 | Yes |
| Non-agent wrapped: GitHub Wrapped generators, WakaTime year in review, Exa Twitter Wrapped | Commits / time / tweets | Web | - | - | - | - | Yes |

The first GitHub-search hit for "claude-wrapped" in names returned 35 repos. Star counts for the other Claude-wrapped repos in that search are all under 25.

### 1.2 The gap

Served well today: cost/token tracking (ccusage, CodeBurn, tokscale), in-app stats (`/stats`, `/insights`), and a few cards.

NOT served today:
- A strictly offline, no-account, no-upload tool with a polished share image and inspectable data flow. Agent Wrapped (Merge) uploads anonymized stats and has a leaderboard. Rudel and yearincode want your sessions or JSON. Most clones are unpolished terminal toys.
- Behavioural/humor stats from message text (counts of "continue", "you're absolutely right", profanity, late-night sessions, interruptions) computed locally and shown only as aggregates. The only trace is one-off blog counts ([TabNews example](https://www.tabnews.com.br/kenimo49/contei-quantas-vezes-o-claude-me-disse-voce-esta-absolutamente-certo-na-semana-passada-47-vezes-em-11-delas-eu-nao-estava-nas-outras-36-o-claude-tamb)).
- A design-quality image (not a terminal screenshot) that works without a browser dependency. lukabudik's SVG card is the closest.
- A zero-install "try it" path with a sample card in the README (most repos only describe it).
- Honest framing for subscription users (API-equivalent cost vs real spend). The CodeBurn thread showed confusion here ([HN 47759035](https://news.ycombinator.com/item?id=47759035)).

## 2. What went viral

| Example | Channel | Hook | Scale | Why it spread |
|---|---|---|---|---|
| [ccusage](https://github.com/ryoppippi/ccusage) | HN [44610925](https://news.ycombinator.com/item?id=44610925) (2025-07-18), plus Claude-community word of mouth, X | "A CLI tool for analyzing Claude Code usage from local JSONL files" and `npx ccusage` | HN 75 pts / 30 comments (earlier submissions 2-4 pts). About 19k stars in 16 months | Solves a pain (costs, limits) with zero setup (one `npx`), fits a hot topic, constant maintenance and many forks/integrations. Not a share artifact |
| [CodeBurn](https://github.com/AgentSeal/codeburn) | Show HN [47759035](https://news.ycombinator.com/item?id=47759035) (2026-04-13) | "$1400/week" shock number and "56% of spend goes to turns with no tools" | HN 112 pts / 27 comments. 11.4k stars in 6 months | A surprising insight in the first comment, no LLM calls, comparison against ccusage. No privacy objections raised in the thread |
| tokscale | Show HN (only 2 pts) plus X/leaderboard | "See who's burning the most tokens" | 5.7k stars | Competitive leaderboard, brag value. Low HN score but high stars, so the audience was elsewhere (likely X/Reddit; unverified) |
| Exa "Twitter Wrapped" 2024 | X, Dec 26 2024 | Free tool: enter handle, get a roast-y recap, "naughty or nice" | Launch tweet reportedly 13.6M views / 59k reposts; "1.7M users" is Indie Hackers' own estimate ([IH](https://www.indiehackers.com/post/tech/exa-an-ai-powered-search-engine-gains-1-7m-users-with-viral-twitter-wrapped-vUAEDrWM4ELz5UHcbyjG), [KYM](https://knowyourmeme.com/memes/twitter-wrapped-2024)) | Zero friction, personalized, flattering/funny, riding an existing demand ("where's Twitter Wrapped?"), big accounts posted theirs |
| [Receiptify](https://www.bustle.com/life/spotify-receipt-receiptify-how-to-make) (2020) | Twitter/Instagram | Your top tracks as a receipt | Origin tweet 36k likes / 31k RTs; over 1M uses in first months (press reports, unverified) | A distinctive visual format (the receipt) that is instantly recognizable and works as a meme template, one-click image download |
| Cursor "Year in Code" | Vendor email/web | Top-1%, days, tokens, streak | Users post on forum/X | Percentile and streak (identity and status) |
| Dozens of Claude Code Wrapped clones (Dec 2025) | Show HN | "Wrapped" | HN 1-15 pts; GitHub 0-87 stars | Counter-example: late, undifferentiated, and "wrapped" is a seasonal hook that needs a December peak and a network |

Patterns to apply:
1. A number that provokes a reaction (tokens, dollars, hours, a percentage "you are in the top X%"). Anchor the HN title and first comment on one surprising insight, not the feature list (CodeBurn pattern).
2. One command, no sign-up: `npx <name>` printing a result in under 10 seconds. Both ccusage and the Merge tool do this.
3. The artifact must be self-contained and recognizable (Receiptify). Design one signature layout.
4. Make a title/archetype the user is proud to post ("Night Owl Refactorer"). Rudel and Merge both use personas.
5. Social proof loops: a hashtag (Merge uses #agentwrapped), a leaderboard (tokscale), or a "compare with a friend" mode. Leaderboards require a server, which conflicts with local-only. Options: an optional opt-in `--share` that posts only 5 numbers, or no leaderboard at all.
6. Timing against demand: the December "Wrapped season" is the real peak. Posting in October means either launching a "month in review" or pre-building for Dec 1-31 and treating October as a soft launch.
7. Cross-pollinate: submit to awesome-claude-code style lists and have the first users share on X.

## 3. Share-artifact design: candidate stats

Scoring: Shareability (S) and Feasibility from local transcripts (F), 1-5. Privacy risk flagged. Data sources: Claude Code JSONL under `~/.claude/projects/<encoded-cwd>/<session>.jsonl` (assistant messages carry `usage` token fields, `model`, tool_use blocks, timestamps), optionally `stats-cache.json`. Codex sessions live under `~/.codex/sessions` (format not verified in this research).

| # | Stat / slide | S | F | Notes and privacy |
|---|---|---|---|---|
| 1 | Total tokens burned (with a human comparison, e.g. "N copies of War and Peace") | 5 | 5 | Safe. Separate cache-read tokens from fresh tokens or the number looks absurd |
| 2 | Hours with the agent (active time, gap-capped, e.g. 5-minute idle cut) | 5 | 4 | Safe. Define the method in the README |
| 3 | Longest session (duration and messages) | 5 | 5 | Safe if the project name is hidden |
| 4 | Persona/archetype title (from rules, e.g. night owl, marathoner, sprinter, delegator, subagent conductor) | 5 | 4 | Safe. Computed on metadata only. Rudel has 9 archetypes already, so make ours funnier and rule-based and open |
| 5 | "You said 'continue' / 'yes' / 'ok' N times" and top 3 most-repeated short prompts | 5 | 4 | Medium risk: it reads prompt text. Show only counts for a fixed allowlist of words, never arbitrary phrases. Arbitrary top phrases opt-in only |
| 6 | "You're absolutely right" counter (assistant text) | 5 | 5 | Safe, fixed phrase list. Known meme ([Gigazine](https://www.gigazine.net/gsc_news/en/20250814-claude-absolutely-right)) |
| 7 | Most-used tool and tool breakdown (Bash, Edit, Read, Grep, MCP tools) | 4 | 5 | MCP tool names can reveal internal services. Hide or generalize custom MCP names by default |
| 8 | Late-night coding ("N sessions after midnight"; busiest hour) | 4 | 5 | Safe. Use local timezone |
| 9 | Streak (longest and current) plus GitHub-style heatmap | 4 | 5 | Safe. Beware the 30-day retention limit (see section 6) |
| 10 | Cost "saved"/API-equivalent value ("$12,419 of API value on a $200 plan") | 5 | 4 | Safe but needs model price table that goes stale. Label clearly as estimate, not a bill |
| 11 | Peak day ("Tuesday Mar 3: 41M tokens") | 3 | 5 | Date reveals work rhythm only. Safe |
| 12 | Parallelism: max concurrent sessions, subagents spawned | 4 | 4 | Safe |
| 13 | Languages touched (from file extensions in tool_use paths) | 4 | 4 | Paths can include names. Only aggregate extensions |
| 14 | Lines added/removed (from Edit/Write inputs) | 4 | 3 | Approximation. Safe as aggregates |
| 15 | Model mix (Opus/Sonnet/Haiku share) | 3 | 5 | Safe |
| 16 | Interruptions/"Esc" count, rejected permissions, "stop" rate | 3 | 3 | Needs careful parsing. Humorous: "You interrupted Claude N times" |
| 17 | Error/retry rate: failed tool calls, "tests failed" loops | 3 | 3 | Safe as counts |
| 18 | Prompt length stats: shortest/longest prompt, words typed vs words generated ("Claude wrote 38x more than you") | 4 | 5 | Safe: counts only |
| 19 | Swearing counter (fixed wordlist) | 4 | 4 | Fixed list, counts only. Funny but optional, off in "professional" mode |
| 20 | Cache hit rate ("98% of context was reused") | 2 | 5 | Niche, pleasing to power users (praised in CodeBurn thread) |
| 21 | Projects count / busiest project | 3 | 5 | HIGH risk: project names leak. Default to "Project A", reveal only with `--include-names` |
| 22 | Fun-fact slide: first prompt of the year/earliest session | 3 | 5 | HIGH risk: prompt text. Opt-in only |
| 23 | Percentile ("top 5% of users") | 5 | 1 | Needs a server or ship a static distribution baked into the package. Use a fixed public-ish baseline and label as approximate, or skip |
| 24 | "Time saved" claim (hours of manual coding avoided) | 4 | 1 | Methodology unsupportable, invites criticism. Skip |
| 25 | Cross-agent summary (Claude Code + Codex + Gemini in one card) | 4 | 3 | Parser per agent. Start with Claude Code, add Codex later |

Rule of thumb: ship fixed-vocabulary counters, never free-text excerpts, and treat any path, project, prompt text, MCP server name, git branch, or username as private. Secrets are present in the raw transcripts (`.env` contents and command output land in the JSONL, per [wmedia.es](https://wmedia.es/en/tips/claude-code-conversations-plaintext-on-disk)), which is also why the tool must never print arbitrary transcript text on the card.

## 4. Privacy and trust

How local-first tools earn trust (observed):
- State "no network calls" and make it checkable: a single small source file or a short dependency tree (lukabudik ships a single .mjs). Provide a build with no network libraries, or a `--offline` guard that fails if any socket opens.
- `--json` / `--dry-run` to print exactly what would be rendered or sent (lukabudik: "`--json` flag to preview the exact payload", redaction on by default, `--include-names` opt-in, `delete` command for uploaded data).
- List the exact paths read (e.g. `~/.claude/projects/**/*.jsonl`) and the exact fields extracted.
- Open source with a permissive license, pinned dependencies, npm provenance.
- Client-side rendering for web variants (yearincode claims browser-only processing).

Objections seen in the research (the evidence base is thin; I did not find a large Reddit/HN privacy flame war specifically about transcript tools):
- In the ccusage HN thread, a commenter objected that "running npx-style tools with full system access normalizes risky behavior" and suggested Deno with read-only permissions limited to `~/.claude` ([HN 44610925](https://news.ycombinator.com/item?id=44610925)).
- Tools that say "upload your sessions" (Rudel) leave payload and storage unspecified. That is the objection to pre-empt.
- A nitrimandylis README criticizes another tool ("npx standout") for uploading prompt text. I could not verify that claim independently (unverified).
- CodeBurn thread had zero privacy objections because it was strictly local with no LLM calls. Strong signal that "local, no LLM" is the winning framing.
- Accuracy complaints: `/insights` reportedly invented stats; `/stats` streaks have bugs. Reproducible, deterministic numbers are a selling point.

README mitigations to include:
1. "Zero network. Verify it:" with a `strace`/`unshare -n`/Little Snitch suggestion, or a test in CI that fails on any network call.
2. A "What is read / What is never read / What appears on the card" table.
3. `--dry-run` printing every field that will appear on the image, `--list-files` showing files scanned, no writing outside the output path.
4. Anonymize by default (project names, paths, MCP names). Opt in with `--include-names`.
5. Fixed-vocabulary text analysis only, with the wordlist in the repo.
6. Tiny dependency tree, lockfile, npm provenance, signed releases, SECURITY.md.
7. Mention that raw transcripts can contain secrets, and the tool never prints or stores them.
8. Run read-only. Note that `npx` executes code, link to source and show a hash.
9. No telemetry, no update ping, no analytics on the project site.

## 5. Launch playbook

### 5.1 Name availability (checked 2026-10-11)

| Name | npm | PyPI | GitHub |
|---|---|---|---|
| `agentwrapped` | TAKEN (merge.dev `experience-team`, v0.1.4, 2026-06-26) | free (404) | repo `sachincse/agentwrapped` (0 stars); user/org `agentwrapped` returned 404 |
| `agent-wrapped` | free (404) | free (404) | at least 14 repos with this name (0-2 stars) incl. `lukabudik`, `geartbuilds`, `lfgcampos`, `vellum-ai`, `nitrimandylis` |
| `claude-wrapped` | TAKEN (`caffeinum`, 1.0.1, 2025-12-17) | TAKEN (v1.0.2, "Your history with Claude Code") | 35 repos matching, e.g. `tspader/claude-wrapped` |
| `agents-wrapped` | not checked | free (404) | `umutkeltek`, `LarsEckart` (0 stars) |

Even though `agent-wrapped` is free on registries, the pronunciation and search collide with agentwrapped.com. Searching "agent wrapped" will return Merge first. This is a branding problem, not only a registry problem.

Name candidates that avoid the collision and the trademark traps (availability NOT checked, verify before use): `agentrecap`, `codewrapped`, `tokenwrapped`, `burnwrapped`, `sessionwrapped`, `agentreceipt` (Receiptify-style: your agent usage as a receipt), `agentyear`, `unwrapped`, `rewind`. A non-"Wrapped" name also removes the Spotify issue. "Receipt" is a strong format idea: a long thermal-receipt image (tokens, "tax", "tip", total) is instantly recognizable and meme-able, and Receiptify proves the format spreads.

### 5.2 README structure that performs for CLI tools

Based on top repos in this niche (ccusage, CodeBurn, lukabudik) and general practice:
1. Name plus one-line value prop plus badges (npm, license, "no network").
2. Hero image/GIF of the real output in the first screen (the card itself, plus a 5-10 s terminal GIF).
3. One-line run: `npx <name>` (and `uvx`/`pipx` if Python). Works without install.
4. 3-4 bullet "what you get".
5. Sample outputs gallery (light/dark, a few personas).
6. Privacy section near the top, not buried.
7. Options (`--year`, `--json`, `--dry-run`, `--include-names`, `--theme`).
8. How numbers are computed (definitions of hours, tokens, cost).
9. Supported agents and roadmap, contributing, license.

### 5.3 Venues, etiquette, timing

- **Hacker News (Show HN):** Title starts "Show HN:". Must be something people can run, not a landing page; don't ask friends to upvote; be available to discuss ([official rules](https://news.ycombinator.com/showhn.html)). Wrapped clones scored 1-15 points; ccusage 75 and CodeBurn 112 came from utility plus a striking insight in the author's first comment. Best day: Tuesday to Thursday per one weak source ([Feedbagel](https://feedbagel.com/post/optimal-posting-time-on-show-hn-revealed-through-data-analysis), unverified); a common heuristic (not verified here) is morning US Eastern, roughly 13:00-16:00 UTC. Do not resubmit repeatedly: ccusage's 2-4 point earlier tries show reposts are tolerated, but one real post should be the plan.
- **r/ClaudeAI:** Has a "Built with Claude" showcase megathread, and feed showcase posts require total karma >= 50 ([mod comment, Apr 2026](https://redlib.groet-infra.nl/r/ClaudeAI/comments/1sly3jm/built_with_claude_project_showcase_megathread/ogxnf5o/?context=3)); Rule 7 covers showcases. I could not fetch the full rules (Reddit blocked), so read them first and lead with value, not a link.
- **r/ClaudeCode (about 14k members per a GummySearch snippet, unverified), r/ChatGPTCoding, r/commandline, r/programming (strict on self-promotion), r/SideProject, r/opensource, r/node:** Check each sidebar. Use a post that shows the output image and the numbers (the "my wrapped" format), not a bare repo link. Disclose that you are the author.
- **X:** Post your own card and tag no one initially. Seed 10-20 developers with early access so their cards appear in replies. Use a consistent hashtag, but note #agentwrapped already belongs to Merge.
- **Others:** Lobsters (needs invite), dev.to, awesome-claude-code lists, Product Hunt (low value for CLIs), Discord servers of Claude/Codex communities.
- **Timing:** Seasonal peak is Dec 1-31 (Spotify Wrapped window; Cursor and clones launched then). Launching in October means competing with less noise but also less pull. Consider: soft launch Oct, with a "Dec wrapped" mode date-aware and a prepared December push.
- **Self-promo etiquette:** disclose authorship, answer every comment quickly in the first 3 hours, accept criticism (esp. privacy), don't cross-post identical text everywhere on the same day, stagger by a day or two.

### 5.4 Realistic star expectations

Evidence: pure Wrapped clones 0-87 stars; Show HN anecdotes of a front-page hit giving about 200-500 stars in a day or two ([Indie Hackers anecdote](https://www.indiehackers.com/product/saas-forge/how-i-made-first-page-of-hn-and-earned-220-stars--LwOrOewqFzFQmgGuRoE), [BookStack](https://www.bookstackapp.com/blog/9000-stars-and-the-effects-of-hacker-news/)); these are anecdotes, not a distribution.
- No traction (post sinks): 3-15 stars total.
- Moderate (some Reddit posts, a few X shares): 25-60 stars in 3 weeks. This is the central estimate for a well-made, differentiated tool.
- Hit (front-page HN or a viral X post): 150-500+.
- 100 stars requires either an HN front-page or a share loop that actually activates (people post their cards with a link or the repo name on the image).
- Put the repo URL/short name on the image footer. This is the single most reliable free distribution mechanism.

## 6. Risks

1. **Name collision.** Agent Wrapped (Merge) holds `agentwrapped` on npm, agentwrapped.com, and the #agentwrapped tag. Building something with the same name invites confusion and arguably a trademark/common-law claim from them. Choose a distinct name.
2. **Anthropic branding.** Anthropic's [trademark guidelines](https://www.anthropic.com/legal/trademark-guidelines) permit use only as Anthropic specifically permits and ban implied affiliation. The [Claude Code legal page](https://code.claude.com/docs/en/legal-and-compliance) states you cannot use the Claude Code or Anthropic names or logos in your own product or feature name or logo, but can state accurately in plain text that your product works with Claude Code. Do not put "Claude" or "Claude Code" in the name or logo (that rules out `claude-wrapped` even if it were free). Use "for Claude Code" descriptively in prose only, add a "not affiliated with Anthropic" disclaimer, and never use the Claude sunburst logo or its orange as brand. (Many existing repos do use "claude-code-wrapped"; they are tolerated, not authorized. This is not legal advice.)
3. **"Wrapped" and Spotify.** I found no evidence of a Spotify trademark action against third-party "Wrapped" tools (searches returned only enforcement about Spotify's own marks, e.g. POTIFY, Spotimo). Many tools use "Wrapped" (Twitter Wrapped, GitHub Wrapped, dozens here). I could not check USPTO records, so whether "Wrapped" is registered for software remains unverified. Risk is low-moderate; avoid "Spotify Wrapped" in the name, don't use Spotify's green, logo, or fonts, and avoid "like Spotify Wrapped" in marketing copy beyond a descriptive mention. A non-Wrapped name (e.g., receipt format) removes the risk entirely.
4. **ToS of reading local transcripts.** Consumer Terms Section 3 restricts access "through automated or non-human means" except via API or where permitted, but that concerns accessing the Services, not reading files on your own disk. Neither the consumer terms nor the Claude Code legal page that I fetched mention reading local transcripts. Reading your own local files is the same thing ccusage and about 100 tools do. The tool must not use OAuth tokens or API credentials and must not call the Anthropic API. Keep `~/.claude/.credentials*` and auth files out of scope in code and README. Not legal advice.
5. **Data availability.** Claude Code deletes transcripts older than 30 days by default (`cleanupPeriodDays`, minimum 1) ([classmethod](https://dev.classmethod.jp/en/articles/claude-code-conversation-history-retention/), [bug report](https://claudeissues.com/issue/62476-bug-claude-code-silently-deletes-conversation-transcripts-after-30-days-by-default)). A "year in review" will often only see about a month of data. This pushes the product toward "month in review", or a recommendation to set `cleanupPeriodDays` to a large value now. `stats-cache.json` may keep longer aggregates (kschrader reads it); verify. Format is undocumented and can change, so tolerate unknown fields and version-test.
6. **Accuracy.** Cost from list prices is an estimate; subscription users misread it (CodeBurn thread). Streak and active-hours definitions need clear docs. Duplicate messages can appear in resumed/forked sessions, so dedupe by message id.
7. **Supply chain / npx.** Users run unknown code with home-directory access. Publish with npm provenance, minimal deps, and 2FA on the registry account.
8. **Social risk.** A card that leaks a client name or an embarrassing prompt is the worst-case story. Anonymize by default and make the share image preview explicit.
9. **Crowding and shelf life.** Wrapped mania peaks in December and fades. Differentiate on something durable (receipt format, behavioural humor, offline guarantee) and keep the tool useful year-round (weekly/monthly mode).

## Recommendations for the spec

- Naming: do not use `agentwrapped`, `claude-wrapped`, or anything with "Claude/Anthropic". Prefer a distinct brand (candidates in 5.1, e.g. a "receipt" concept) with a tagline mentioning "for Claude Code, Codex and others" in prose. Verify npm, PyPI, GitHub and a domain right before committing.
- Positioning one-liner: "Your coding agent usage as a shareable receipt. 100% offline: no accounts, no uploads, no LLM calls, verify with `--dry-run`."
- v1 slides (6-8): (1) Tokens burned with a funny comparison, (2) Hours together + longest session, (3) Persona/archetype (rule-based), (4) Top tools + most-used model, (5) Late-night/peak-hour + streak heatmap, (6) Fixed-vocabulary habit counters ("continue", "you're absolutely right", interruptions), (7) API-equivalent value ("what this would have cost"), (8) Summary card/receipt designed for sharing, with repo name in the footer.
- Defaults: anonymize all project names, paths, MCP names and prompt text; free-text snippets only behind `--include-names` / `--include-text`.
- Run via `npx <name>` (Node) in under 10 s with a rendered PNG written locally; no network, no telemetry, tiny dependency tree, npm provenance.
- Provide `--dry-run`, `--json`, `--list-files`, `--since/--until` (default last 30 days given retention, `--year` when data exists), `--theme`, light/dark.
- Support Claude Code first, add Codex as the second parser (differentiator vs Claude-only clones); design the parser interface for more.
- Ship a sample card in the README hero and a December-aware mode, and plan the launch around one HN "Show HN" with a striking-number first comment, then staggered Reddit/X posts.
- Skip leaderboards and percentiles in v1 (needs a server, conflicts with "offline"). Optionally add a later opt-in "submit 5 numbers" mode with a visible payload.
- Add a "not affiliated with Anthropic, OpenAI or Spotify" disclaimer and avoid third-party logos and brand colors.

## Open questions

1. Final name: pick after availability checks; is the "receipt" concept acceptable, or does the team want to keep "Wrapped" for search discoverability despite the Merge collision?
2. Is the product a "month in review" (matching 30-day retention) or "year in review" (needs `stats-cache.json` or users who raised `cleanupPeriodDays`)? What exactly does `stats-cache.json` retain and for how long?
3. Which image stack: pure SVG-to-PNG (no browser, small deps) vs headless Chromium (heavier)? lukabudik's SVG approach suggests the former is viable.
4. Codex transcript format and location, and whether Gemini CLI stores usable transcripts, were not verified here.
5. How is Agent Wrapped (Merge) actually performing (source repo? star count? uploads what?). It was not possible to see their repo or real adoption numbers; worth a hands-on look (run it in a sandbox) before positioning against it.
6. Reddit rules for r/ClaudeAI, r/ClaudeCode could not be fetched; read them manually, and check the account karma needed (r/ClaudeAI requires >= 50 total karma for feed showcases).
7. Does the "Wrapped" term appear in a USPTO registration covering software? Not checked.
8. Is the license "Other/NOASSERTION" on ccusage a real license issue for borrowing ideas or code (README says MIT; confirm)? Do not copy code without checking.
