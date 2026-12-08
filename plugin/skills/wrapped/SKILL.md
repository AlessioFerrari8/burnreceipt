---
name: wrapped
description: Turn the user's Claude Code history into a short "wrapped" video (yearly or monthly) - numbers computed offline by burnreceipt, story written by you, rendered with HyperFrames. Use when the user asks for a wrapped or a recap of their coding-agent year or month, e.g. "wrapped", "my year with Claude", "Claude Code wrapped", "wrapped 2026", "fammi il wrapped", "wrapped di novembre", /burnreceipt:wrapped.
---

# Wrapped

Make a 1080x1920 MP4 that tells the user's year (or month) with Claude Code. burnreceipt computes every number offline; you write only words; HyperFrames renders the video.

Paths below written as `<skill dir>` mean the base directory of this skill, which Claude Code shows when it loads the skill. Commands are POSIX shell (on Windows the Bash tool is Git Bash). Use the pinned versions exactly as written.

## 1. Pick the period

- No period named: the current year, `--year <Y>`.
- A year named ("wrapped 2025"): `--year <Y>`.
- A month named ("wrapped di novembre"): `--month YYYY-MM`. Without a year, take the most recent occurrence that is not in the future.

Below, `<period flags>` is `--year <Y>` or `--month YYYY-MM`, and `<label>` is `<Y>` or `YYYY-MM`.

## 2. Pick the work folder

Use `~/burnreceipt-wrapped/<label>` unless the user names another folder. Never work inside the user's repository: `stats.json` holds real project names. Create the folder and run every following step from it.

## 3. Get the numbers

1. Check `node --version` is 20 or newer.
2. Run `npx -y burnreceipt-cli@0.2.0 <period flags> --json --include-names > stats.json`.
3. If it exits 1, show the user the message and stop:
   - "No activity in <Y>": offer another year (the message says what the prompt history covers).
   - A month without transcripts: offer the yearly wrapped (`--year`) instead.
4. Read the `warning:` lines on stderr and tell the user, in one or two sentences, what the data covers and what is missing.
5. Yearly only: if `year.prompts` is 0, the prompt history is missing and only the stats cache counted. Leave out the `hours`, `map` and `persona` scenes, which would show zeros, and say why.

## 4. Get the excerpt

Run `npx -y burnreceipt-cli@0.2.0 <period flags> --highlights --include-names` and read it from stdout. Never save it to disk: it holds the openers of real prompts.

- It lists the top projects with their first session prompts (`openers`) and the busiest day.
- If `projects` is empty there is no project story: set `"skip": true` on the `project` scene.
- Its project names are the names in `stats.json`, but it ranks projects by prompts, while the monthly `projects.top` ranks them by active time. The `project` scene shows the first project of `year.projects.top` (yearly) or `projects.top` (monthly): find that one in the excerpt by name, not by position.

## 5. Ask about project names

Show the user the names in `year.projects.top` (yearly) or `projects.top` (monthly) from `stats.json`, and say they will appear in the video. Ask which ones to hide. Put those names, exactly as written in `stats.json`, in `hiddenProjects` (at most 5). Do not run the CLI again: the video turns hidden names into aliases.

A project named `~` is the user's home folder: sessions started there, not one repository. If it is the first project, the scene already shows `~` large: give it a title that says what it is (for example "Home base"), not the bare `~` again.

## 6. Write `story.json`

Write it in the user's language (the language they talk to you in). Start from `<skill dir>/story.example.json`.

```json
{ "version": 1, "period": "year", "lang": "en", "hiddenProjects": [],
  "scenes": [{ "id": "intro", "title": "Your {{year.year}} with Claude Code", "line": "..." }] }
```

- `period`: `"year"` or `"month"`, matching `stats.json`. `lang`: a BCP 47 tag such as `en` or `it`.
- `scenes`: every scene of the period, once, in this order. Never remove a scene: set `"skip": true` when its data is missing. `intro` and `receipt` can never be skipped.
  - Year: `intro, hours, map, project, top3, wildest, habits, models, persona, note, receipt`.
  - Month: `intro, hours, map, project, habits, persona, receipt`.
- Each scene: `title` (at most 40 characters, not empty) and `line` (at most 90). Each `{{…}}` counts as 10 characters.
- Tone per scene:
  - 🎉 flex: `intro`, `hours`, `map`, `models`.
  - 😏 ironic: `wildest`, `habits`, `persona`.
  - 🧾 serious: `project`, `top3`, `note`, `receipt`. `note` is one honest sentence about the period.

### Numbers only through placeholders

Never type a digit. Every number, year and date goes through `{{path}}`, a path from the root of `stats.json`: `{{year.activeHours}}`, `{{year.projects.top.0.name}}`, `{{period.label}}`. No spaces inside the braces. A placeholder must point at a number, a non-empty string or an estimated figure; if the value is `null` or missing, pick another key or skip the scene.

Useful keys for a yearly story. The `year.*` and `period.*` keys always exist, but those marked (may be null) are `null` when Claude Code's stats cache is missing, and `year.projects.top` and `year.modelTokens` can be shorter than the indexes below. The `counters.*` keys exist only when there are recent transcripts. `story.example.json` uses some nullable keys: when the validator flags one, pick another key or skip the scene.

| Scene | Keys |
|---|---|
| intro | `year.year`, `year.activeDays` |
| hours | `year.activeHours` (always an estimate: the video adds "≈", so do not write "about") |
| map | `year.longestStreak`, `year.activeDays`, `year.busiestDay.date` (may be null) |
| project | `year.projects.top.0.name`, `.prompts`, `.activeDays`, `.firstDay`, `.lastDay` |
| top3 | `year.projects.count`, `year.projects.top.1.name`, `year.projects.top.2.name` |
| wildest | `year.longestSession.date`, `year.longestSession.messages` (may be null), `year.busiestDay.prompts` (may be null) |
| habits | `year.prompts`, `year.busiestDay.date` (may be null), `counters.*` (recent only) |
| models | `year.modelTokens.0.model`, `year.modelTokens.0.tokens`, `year.cost.exactYearUsd`, `year.cost.recentUsd` (often `null`) |
| persona | `year.persona.title`, `year.persona.reason` |
| receipt | `year.prompts`, `year.sessions` (may be null), `year.toolCalls` (may be null), `year.messages` (may be null) |

The tokens and `year.cost.exactYearUsd` cover only the days of the stats cache, from `year.coverage.statsCache.from`: when that day is after 1 January, do not call them the year's (the models scene prints the day).

In a yearly `stats.json`, `period.*` describes the recent window of the root keys (`counters.*`, `cost.*`), not the year: for the year use `year.year`. Name projects only through `year.projects.top.N.name`, the list the user confirmed: the validator refuses `projects.top.N.name` and `sessions.longest.project` in a yearly story.

For a monthly story use the root keys: `activeMs`, `prompts.count`, `sessions.count`, `projects.top.0.name`, `persona.title`, `persona.reason`, `period.label`, `counters.*`.

`year.persona.title`, `year.persona.reason`, `persona.title` and `persona.reason` are fixed English text. Use the reason only in an English story; in any other language, paraphrase the persona in the story's language with the numeric keys. The title may stay as a name or be translated in your own words.

### Words

- Tell what the user built from the excerpt, but never quote a prompt word for word: paraphrase the openers.
- Most scenes already show their main figures large (the hours and their exact and estimated parts, the project's prompts, the longest session and the busiest day with their dates, the favourite hour and the habit counters, the tokens of each model, the receipt rows): the line should add something, not repeat those numbers.
- Never write a hidden project name, in any case. A placeholder that points at one is fine.

## 7. Validate

Run `node "<skill dir>/scripts/validate-story.mjs" story.json stats.json`. Fix every error it prints and run it again until it prints `ok`.

## 8. Build the video project

Run `node "<skill dir>/scripts/build-video.mjs" story.json stats.json video`, adding `--audio <file>` only when the user gives you an audio file of their own (the video is silent by default). It prints `{"dir": "...", "durationS": N}`. It needs neither Chrome nor FFmpeg: always run it, because the `video` folder is also the HTML preview of step 11.

## 9. Check the renderer

1. `node --version` must be 22.19 or newer.
2. Run `HYPERFRAMES_NO_TELEMETRY=1 npx -y hyperframes@0.10.20 doctor --json` and read `.ok` (it always exits 0). Optional checks (`optional: true`, such as `Version`, whisper-cpp, Kokoro, MusicGen) can fail without making `.ok` false: ignore them.
3. If `.ok` is false, the failing checks are those in `checks` with `ok: false` and no `optional: true`. Name each one and tell the user how to fix it:
   - Chrome: `HYPERFRAMES_NO_TELEMETRY=1 npx -y hyperframes@0.10.20 browser ensure`.
   - FFmpeg or FFprobe: install FFmpeg with the system package manager, or set `HYPERFRAMES_FFMPEG_PATH` and `HYPERFRAMES_FFPROBE_PATH` to the binaries (the Ubuntu snap installs FFprobe as `/snap/bin/ffmpeg.ffprobe`, not on the `PATH`). Run `doctor` again with them set, and set them for step 10 too.

Rendering needs Internet: `npx` downloads HyperFrames and the video loads GSAP from jsDelivr. burnreceipt itself stays offline.

If the renderer cannot be fixed now, go to step 11.

## 10. Render

From the work folder, run `(cd video && HYPERFRAMES_NO_TELEMETRY=1 npx -y hyperframes@0.10.20 render --quality delivery -o ../wrapped-<label>.mp4)`. The subshell keeps the work folder as the current directory. It can take minutes: use a long timeout (up to 10 minutes), or run it in the background with a log and wait for `Render complete` or `Render failed`.

## 11. Fallback without Chrome or FFmpeg

Still give the user something to share. Run these from the work folder:

- Monthly: `npx -y burnreceipt-cli@0.2.0 --month YYYY-MM --out receipt`.
- Yearly: `npx -y burnreceipt-cli@0.2.0 --out receipt`, and say the receipt covers the last 30 days (`--year` makes no images).
- In both cases, offer the HTML preview of the project built in step 8: `(cd video && HYPERFRAMES_NO_TELEMETRY=1 npx -y hyperframes@0.10.20 preview)`. It plays the video in the user's own browser and needs neither Chrome nor FFmpeg, but it needs Node.js 22.19 or newer and Internet, like rendering: with an older Node.js, say the preview needs it too.
- Say exactly what to install to get the MP4 (step 9).

## 12. Answer

Reply with:

- the full path of the MP4 (or of the PNG files);
- two or three lines of the story;
- a caption ready to post, ending with `npx burnreceipt-cli`.
