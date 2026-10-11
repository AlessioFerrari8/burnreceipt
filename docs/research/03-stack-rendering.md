# 03 - Stack, rendering and distribution for AgentWrapped

Date: 2026-10-11. Machine: Ubuntu x64, 12 cores, Node 24.18 / npm 11.16, Python 3.13, Rust 1.92, Chrome 442 MB on disk.
All numbers below were measured here unless marked "(not measured)". All data is fake/synthetic; no real transcripts were read.
PoC code: `docs/research/poc/` (`node_modules` is git-ignored; `npm i` there to re-run).

## TL;DR

- Rendering: **satori (element tree -> SVG) + @resvg/resvg-js (SVG -> PNG)**, with fonts bundled in the package. 1080x1920 slide in ~0.5 s, ~120 MB RSS, no browser, offline. Quality is excellent (see `poc/sample-slide.png`).
- Language: **TypeScript on Node >= 20, via `npx`**. BUT the "everyone has Node because Claude Code is npm" claim is **no longer true**: current docs make the *native installer* (curl/irm) the recommended method; npm is an alternative and the binary does not call Node at runtime. So Node is likely present for most devs, not guaranteed. Mitigate with a Rust/standalone binary later (optional, see section 3).
- Streaming JSONL: Node ~2.7 s/GB (manual buffer split), 3.7 s with `readline`; Python 5.0 s/GB; Rust (typed serde) 0.7 s/GB. All are fine; parsing is NOT the bottleneck for a "Wrapped" tool.
- Terminal: `picocolors` + hand-written bars/boxes (+ optionally `@clack/prompts` for intro/spinner). Inline PNG preview via iTerm2 (OSC 1337) and Kitty (APC) protocols hand-written (~40 lines); skip sixel.

## 1. Rendering approaches

### Measurements (PoC, 1080x1920, fake data)

| Run | Time | RSS |
|---|---|---|
| satori layout -> SVG | 150-180 ms | - |
| resvg-js (native) SVG -> PNG, no big blur | 330-400 ms | ~115-120 MB |
| **total, one slide, native** | **~0.5 s** | **~120 MB** (peak 120-170 MB) |
| resvg-js with `box-shadow` blur 60px | **2.4-2.8 s** | 165 MB |
| resvg-wasm (same SVG) | init 37 ms + render 1.55 s | 117 MB |
| @napi-rs/canvas (Skia), simplified slide | 140 ms | 127 MB |
| Headless Chrome `--screenshot` of the SVG | 1.4 s, 243 MB peak | needs 442 MB install |
| full `npx` of a bundled PoC, cold npm cache (this network) | **15 s** (mostly registry/download) | - |
| same, warm npx cache | **2.1 s** (npx overhead ~1.4 s + render 0.7 s) | - |

Important gotcha found: large Gaussian blurs (box-shadow blur >= ~40-60 px on a big element) make resvg 6-7x slower (0.4 s -> 2.5 s). Blur <= 24 px stays at ~0.4 s. Keep shadows small or fake glows with stacked translucent shapes. Rendering 10 slides at 0.5 s is 5 s; fine, and slides can be rendered in parallel with `Promise.all` (resvg-js render is sync, so use worker_threads if you care).

PoC also found a satori/yoga pitfall: `padding` is NOT included in `width/height` unless you set `boxSizing: 'border-box'` on every sized element, otherwise content overflows the canvas (my first render clipped the card and hid the footer).

### Comparison

| | (a) satori + resvg | (b) Puppeteer/Playwright | (c) @napi-rs/canvas | (d) Python Pillow/cairo | (e) Rust resvg/tiny-skia | (f) HTML/SVG file, user saves |
|---|---|---|---|---|---|---|
| Install size | satori 20 MB unpacked on disk (esbuild bundle: **1.3 MB**), resvg-js 4.4 MB per platform (+68 KB loader). Total tarball for PoC incl. 4 fonts: 619 KB (+4 MB native fetched per platform) | puppeteer-core 6 MB but needs Chrome (150-450 MB; here 442 MB on disk). Unacceptable for npx unless reusing system Chrome (not guaranteed) | 125 KB loader + **34.8 MB** native per platform | Pillow wheel 6.9 MB (pip), pycairo needs system libcairo (bad). Pillow has no gradients/shadows/flexbox: all manual | Binary ~3-6 MB (not measured); crates `resvg 0.48`, `tiny-skia 0.12` | 0 (pure JS/HTML) |
| npx cold start | ~15 s first time (download), ~2 s later | dominated by browser download (minutes) | like (a) but heavier | n/a (pipx/uvx) | n/a | ~ same as any pure-JS CLI |
| Fonts | Pass TTF/OTF/WOFF (not WOFF2) buffers; text is converted to **paths in the SVG**, so resvg needs no system fonts (set `loadSystemFonts:false`). 4 fonts = ~106 KB (@fontsource latin subsets). Variable fonts partly supported | system or web fonts, any | `GlobalFonts.registerFromPath`, OK | `ImageFont.truetype`, OK | `fontdb` | WOFF2 inlined as base64 in the file |
| Emoji | No colour emoji font. Offline solution: `graphemeImages` option maps each emoji to a data-URI SVG (tested OK, see `poc/emoji-test.mjs`). Bundle only the ~30 emoji you use (Twemoji/Noto SVGs). Default `loadAdditionalAsset` would fetch from network: do not use | Uses system emoji font (if any) | **Tofu boxes** in my test even with Noto Color Emoji installed (font family fallback failed), and machines without emoji fonts fail | needs `embedded_color` + CBDT font | same as resvg | OS emoji fonts, free |
| Gradients / radius / shadow / charts | Linear/radial gradients, border-radius, borders, box-shadow, `background-clip:text` gradient text (worked in PoC), transforms, opacity, flexbox only (no grid, no `display:block` flow). Charts = divs or inline SVG `<svg>` children (supported). | full CSS | full canvas 2D API, charts by hand | manual | SVG only, build strings by hand | full CSS/SVG |
| Quality 1080x1920 / 1080x1350 | Excellent (antialiased, crisp paths) | Excellent | Excellent | OK, no AA on some shapes unless supersampled | Excellent | Excellent, depends on browser |
| Prebuilt binaries | resvg-js: darwin x64/arm64, linux x64/arm64 gnu+musl, linux arm gnueabihf, win32 x64/ia32/arm64, android. Covers everything Claude Code supports (it supports linux-x64/arm64 gnu+musl, darwin arm64/x64, win32 x64/arm64) | Chrome downloads per platform | @napi-rs/canvas: broad (darwin, win, linux gnu/musl, arm), glibc >= 2.x requirements for some | wheels widely available | build/ship your own per target | n/a |
| Failure modes | npm run with `--no-optional` / `--omit=optional` or corporate proxy blocks the optional dep -> "native binding not found". **Fallback to resvg-wasm** (always works, 4x slower: 1.5 s). resvg-js is last released 2.6.2 (repo still has commits mid-2026), so maintenance risk is low-moderate | Chrome missing/sandbox errors (`--no-sandbox` as root), CI docker | musl needs the musl package; larger | needs Python + wheel | cross compile matrix | user has to know to "save as" |

### Verdict on rendering

1. **Primary: satori + resvg-js**, with automatic fallback to `@resvg/resvg-wasm` (dynamic `import`, wasm shipped in the package: +2.5 MB) when the native binding fails to load. Both produced a byte-identical PNG size (237 KB) in the PoC (same SVG).
2. **Always also emit the SVG** (satori gives it for free) and optionally a **self-contained `wrapped.html`** (option f) that embeds the SVG slides: zero-risk fallback, and works even if the PNG step crashes. A "Download PNG" button in the HTML can use `<canvas>` + `drawImage(svgImage)` (fonts are already paths, so no font problems).
3. Do not use Puppeteer (browser download) or canvas (tofu emoji, 35 MB binary). Pillow only if the project becomes Python.
4. Rust option (e) is viable if the author goes the Rust way, but there is no flexbox: you would write SVG by hand.

### PoC artefacts

- `poc/render-satori.mjs` : the slide (dark gradient bg, "1,284h" gradient text, title, weekday bar chart in a glass card, footer). Run: `node render-satori.mjs [WxH] [out.png]`.
- `poc/sample-slide.png` (1080x1920), `poc/sample-card-1080x1350.png`: viewed; looks professional (sharp text, smooth gradients, rounded bars, soft shadow). Space Grotesk numerals look great for the hero number; JetBrains Mono for labels.
- `poc/render-wasm.mjs`, `poc/render-canvas.mjs`, `poc/emoji-test.mjs`: alternative candidates.
- Bundling check: `esbuild --bundle --minify` of the whole render script = 1.3 MB single file, externalising only `@resvg/resvg-js`.

## 2. Language / distribution

### Claude Code distribution (verified from https://code.claude.com/docs/en/setup, today)

- "Native Install (Recommended)": `curl -fsSL https://claude.ai/install.sh | bash` (macOS/Linux/WSL), `irm https://claude.ai/install.ps1 | iex` (Windows). Homebrew cask, WinGet, apt/dnf/apk repos also offered.
- npm (`npm install -g @anthropic-ai/claude-code`, needs Node 22+) still exists, but it only pulls a per-platform native binary ("The installed `claude` binary does not itself invoke Node").
- So the claim "Claude Code users have Node because it is on npm" is **only partly true in 2026**: many users installed with the native installer, Homebrew or WinGet and may have no Node. Developers using Claude Code usually have Node anyway for web work, but it cannot be assumed (data-science/Go/Rust users, Windows non-devs).
- Transcript location per docs: `~/.claude/` (settings and session history live there; Windows `%USERPROFILE%\.claude`). (Exact `projects/**.jsonl` layout is covered by another research doc.)

### Streaming-parse benchmark (synthetic 1.07 GB, 85,486 lines; mix of 400 B / 3 KB / 30-200 KB lines; each line `JSON.parse` + sum a field)

| Impl | Time | Peak RSS |
|---|---|---|
| Node `readline` + JSON.parse | 3.7 s | 154 MB |
| Node manual Buffer split on `\n` (1 MiB chunks) + JSON.parse | **2.7 s** | 123 MB |
| Python 3.13 `for line in f` + `json.loads` | 5.0 s | 11 MB |
| Rust serde_json typed (only needed fields) | **0.7 s** | few MB |

Files for repro: `poc/gen-synth-jsonl.py`, `poc/bench-node.mjs`, `poc/bench-python.py`, `poc/bench-rust-main.rs`. A 1 GB generated file was left only in the scratchpad (not committed). Notes: real lines contain big tool outputs; skipping `JSON.parse` for irrelevant line types by a cheap `indexOf('"type":"user"')` pre-check will speed Node further (a "parse everything" case still ~3.7 s because every line matched in my synthetic data). A 10 GB history is ~30 s in Node: show a progress bar. Parallelism with `worker_threads` per file is easy if needed.

### Comparison

| | TypeScript / Node (`npx`) | Python (`pipx`/`uvx`) | Rust (single binary) |
|---|---|---|---|
| User friction | `npx agentwrapped` - 1 command if Node present (likely, not certain). Windows/macOS/Linux identical | needs Python + pipx/uv; Python is on macOS/Linux but pipx is rarely installed; `uvx` needs uv | zero runtime deps, but needs a way to get it: `cargo install` (slow compile, needs toolchain), `cargo-binstall`, GitHub release download, `curl | sh`, brew, winget. Can ALSO be distributed through npm (esbuild/biome style: per-platform optional deps + launcher), which is what Claude Code itself does |
| Parse speed | 2.7-3.7 s/GB | 5 s/GB | 0.7 s/GB |
| Memory | 120-150 MB with 1 MiB chunks (don't use `readFileSync` / `split('\n')` on whole file: V8 string limit ~512 MB-1 GB) | very low | very low |
| Image rendering | satori + resvg: best tooling | Pillow is clumsy for this design | resvg great, no layout engine |
| Publishing | npm + provenance, trivial | PyPI trusted publishing, easy | crates.io + GitHub Actions cross-build matrix + signing/notarisation for macOS (painful) |
| Rewrite by hand (student) | Author already ships a TS CLI on npm; same toolchain. JSX/object trees readable | Easiest syntax, but weakest rendering path | Author knows ratatui; borrow checker + serde schemas for loosely typed JSON is more work; rendering needs hand-built SVG |

**Recommendation: TypeScript on Node >= 20, published to npm, run with `npx agentwrapped`.** Rationale: best rendering story (satori), the author already did npm publishing, identical on 3 OSes, single bundled file with 1 native dependency. Document a fallback: "No Node? install Node LTS or use the standalone binary" and, as a v2 stretch, produce a Node SEA / `bun build --compile` binary (not measured) attached to GitHub releases for the Claude-Code-native-installer crowd. Revisit Rust only if parse time on very large corpora becomes a complaint (it will not at < 10 GB).

## 3. Terminal output

Sizes (npm unpacked, today): picocolors 1.1.1 = 6 KB, 0 deps; chalk 6.0.1 = 56 KB; @clack/prompts 1.8.1 = 94 KB (+ @clack/core, sisteransi, fast-wrap-ansi, fast-string-width); boxen 9.0.0 = 40 KB but pulls chalk, cli-boxes, type-fest, wrap-ansi, slice-ansi, widest-line; cli-table3 0.6.5 = 46 KB (+string-width); **ink 8.0.0 = 620 KB + react** (and yoga): overkill for a one-shot summary; terminal-image 5.0.1 pulls jimp (heavy).

Pick (bundled by esbuild, so install size is almost irrelevant, but each dep adds audit surface):

1. `picocolors` for colours (respects `NO_COLOR`/non-TTY).
2. Hand-written helpers (~60 lines): unicode block bars (`▁▂▃▄▅▆▇█`) for sparklines/weekday histogram, a box with `┌─┐`, a right-aligned stats table. Needs `string-width` equivalent only if non-ASCII names appear; otherwise `s.length`.
3. Optional: `@clack/prompts` only for `intro()/outro()/spinner()/log` styling and a progress spinner while parsing GB of data. If you want zero deps skip it and write `\r` progress.
4. Inline PNG preview, implemented by hand, behind a flag/auto-detect:
   - iTerm2 inline image: `ESC ] 1337 ; File=inline=1;width=40;preserveAspectRatio=1:<base64> BEL` (iTerm2, WezTerm, mintty, VS Code with setting).
   - Kitty graphics: `ESC _ G f=100,a=T,m=1;<base64 chunk> ESC \` in 4096-byte chunks (kitty, Ghostty, WezTerm).
   - Detect via env: `TERM_PROGRAM` (iTerm.app / WezTerm / vscode), `KITTY_WINDOW_ID`, `TERM=xterm-kitty`, `GHOSTTY_RESOURCES_DIR`. Skip sixel (needs an encoder, patchy support) and tmux passthrough. If undetected, print the path of the PNG and an OSC 8 hyperlink `file://...`. (Sources: protocol/terminal mapping from the `isee` project and ucs-detect docs.)
5. Always: `--no-color`, `--json` (machine-readable stats, also good for the spec/tests), non-TTY detection.

## 4. Project skeleton (concrete)

```
agentwrapped/
  package.json            # "type":"module", "bin": {"agentwrapped":"dist/cli.mjs"}, "files":["dist","fonts"], engines node>=20
  tsconfig.json           # target ES2022, module NodeNext, strict, noEmit (tsup/esbuild emits)
  tsup.config.ts          # entry src/cli.ts, format esm, platform node, target node20, minify, clean, noExternal all but @resvg/resvg-js, banner shebang
  biome.json              # lint+format in one dev dep (or eslint+prettier if the author prefers)
  vitest.config.ts
  src/
    cli.ts                # arg parsing (node:util parseArgs, no dependency), orchestrates
    sources/              # one adapter per agent (claude-code.ts, codex.ts, ...) -> normalized events
    parse/jsonl.ts        # streaming line reader (Buffer split) + progress callback
    stats/                # pure functions: events -> Stats (unit-tested)
    render/
      slides/*.ts         # one file per slide, returns satori element tree via tiny h()
      theme.ts            # colours, sizes (1080x1920 / 1080x1350)
      png.ts              # satori -> resvg-js, fallback resvg-wasm
      fonts.ts            # loads ../fonts/*.woff relative to import.meta.url
      emoji.ts            # grapheme -> data-URI SVG map
    term/                 # picocolors summary, inline-image protocols
  fonts/                  # Inter 400/700, Space Grotesk 700, JetBrains Mono 400 (all OFL, ~106 KB as latin woff) + LICENSE files
  test/fixtures/          # tiny synthetic JSONL
  .github/workflows/{ci,release}.yml
```

- No JSX needed: the h() helper (see PoC) keeps TS simple. If the author prefers JSX, satori accepts the React-style element objects without React installed using a custom `jsxImportSource`/`h`; keep it as plain objects for the minimal stack.
- Dependencies at runtime: `satori`, `@resvg/resvg-js` (optionalDeps handled by npm), `@resvg/resvg-wasm` (fallback), `picocolors`. Bundle everything except `@resvg/resvg-js` and wasm file. Result: ~1.3 MB JS + 106 KB fonts + 2.5 MB wasm; npm pulls the 4 MB native only for the user's platform.
- Fonts: keep as real files in `fonts/` and read via `new URL('../fonts/x.woff', import.meta.url)` (works from the bundled `dist/cli.mjs`, as the PoC `npx` run confirmed). Use `.woff`/`.ttf`, not `.woff2` (satori cannot read WOFF2). Check Latin subset covers accented names (Latin-1 included in @fontsource `latin`; add `latin-ext` if needed).
- Cold-start tips: single bundled ESM file, lazy `import()` of satori/resvg only when rendering (so `--json` and `--help` start in ~50 ms), no CJS interop, no `ink`/`react`.
- Tests: `vitest` for stats (pure), fixture JSONL parser tests, and a **golden-image smoke test** that renders each slide and asserts PNG signature + dimensions (do not pixel-diff across platforms, antialiasing differs).
- CI matrix: ubuntu/macos(arm)/windows x Node 20/22/24, run `npm ci && npm run lint && npm test && npm run build && node dist/cli.mjs --demo` (a `--demo` flag generating fake data is both a test and the best README GIF source). Also one Alpine (musl) container job to prove resvg-js musl binding works.
- Release: GitHub Actions on tag `v*`: `permissions: { contents: read, id-token: write }`, `actions/setup-node` with `registry-url`, `npm install -g npm@latest` (trusted publishing needs npm >= 11.5.1; Node 22 ships 10.x), `npm publish --provenance --access public`. Prefer **npm trusted publishing (OIDC)** configured on npmjs.com for the package/workflow (no long-lived token; classic tokens were revoked Dec 2025 per community reports; configuring needs the package to exist, so publish 0.0.1 manually first). Verify details against docs.npmjs.com (search results were community posts, not official docs).
- Windows: use `path`/`url.fileURLToPath` only, no shell, no symlinks. Output default `./agentwrapped-2026/` (or `~/Pictures`?) - decide in spec.

## Recommendations for the spec

1. Stack: TypeScript, Node >= 20, ESM, one bundled file (tsup/esbuild), published as `agentwrapped` on npm; `npx agentwrapped` is the primary command.
2. Rendering: satori -> SVG -> `@resvg/resvg-js` -> PNG, with `@resvg/resvg-wasm` fallback; also always write the SVGs and a self-contained `wrapped.html`.
3. Output formats: 1080x1920 slides (stories) plus one 1080x1350 summary card; budget ~0.5 s/slide, ~150 MB RSS.
4. Bundle fonts (Inter, Space Grotesk, JetBrains Mono; OFL; WOFF/TTF, not WOFF2) and a fixed emoji set as SVG data URIs via `graphemeImages`; never fetch anything at runtime (satori's default emoji loader hits the network: forbid).
5. Design rules from the PoC: `boxSizing:'border-box'`, flexbox only, blur <= 24 px (large blurs cost 2 s in resvg), prefer gradients over blurs for glow.
6. Streaming parser: 1 MiB chunk + Buffer `\n` split, `JSON.parse` only lines passing a cheap substring pre-filter, progress bar to stderr; budget ~3 s/GB. Never read whole files.
7. Terminal UI: `picocolors` + hand-written bars/box; optional iTerm2/Kitty inline preview by env detection; `--json`, `--no-color`, `--demo` (fake data) flags.
8. Do not assume Node is installed for Claude Code users (native installer is now the recommended install). README must say "needs Node 20+" and link to a fallback (standalone binary via GitHub Releases as a later milestone).
9. Quality gates: vitest, biome, CI on 3 OSes + Alpine, `npm publish --provenance` through trusted publishing.
10. Privacy statement in spec: no network at runtime, zero telemetry; the tool should also redact/avoid project names and prompt text in the image by default (shareable image).

## Open questions

- Is a 4 MB native + 2.5 MB wasm install acceptable, or should the wasm fallback be a lazily-installed optional dependency (`@resvg/resvg-wasm` as `optionalDependencies`/peer)?
- Do we want a standalone binary (Node SEA/bun compile or Rust) for users without Node? Needs a measurement of SEA size with satori/resvg (native `.node` addons complicate SEA; wasm path would be easier).
- Which agents/transcript formats are v1 (Claude Code, Codex CLI, Gemini CLI, Cursor, ...)? (research docs 01/02); this affects the normalised event schema, not the stack.
- Which emoji set and licence (Twemoji CC-BY 4.0 needs attribution; Noto Emoji is Apache 2.0/OFL)?
- Font licensing/attribution inside the image footer: OFL needs no attribution in output, only the licence files shipped in the package.
- Output location and file naming; whether to auto-open the folder (`open`/`xdg-open`/`start`) after render.
- Minimum Windows/macOS test coverage: I could only run Linux x64 here; ARM mac and Windows paths are inferred from the published platform packages of resvg-js, not tested.
- Locale (the author is Italian): translate slide copy? Latin subset handles accents, but number/date formats need `Intl`.
