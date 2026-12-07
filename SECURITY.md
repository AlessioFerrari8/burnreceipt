# Security

## Reporting a vulnerability

Please report it privately: https://github.com/AlessioFerrari8/burnreceipt/security/advisories/new
Do not open a public issue. You will get an answer within a week.

## What burnreceipt does, by design

- Reads `<claude-dir>/projects/**/*.jsonl` always. Also reads `<claude-dir>/history.jsonl` with `--month` (timestamps only) and with `--year` (timestamp, project folder and session id), and `<claude-dir>/stats-cache.json` with `--year`. Never reads credentials or settings files.
- Reads the text of your prompts in memory to measure it and to drop slash commands. It prints some of it only with `--highlights`, as an excerpt on stdout meant for your own agent. Nothing else holds prompt text: not the images, not `--json`.
- Opens no network connection (enforced by tests and by a CI job in an empty network namespace).
- Writes only inside the `--out` folder.
- Starts a child process only for `--open` (the system image viewer).

## The Claude Code plugin

- The wrapped skill runs inside your own agent: the `--highlights` excerpt is read by the model you already use, and the skill never saves it to disk.
- Rendering the video is the only step that uses the network: `npx` downloads HyperFrames, and the video loads GSAP from jsDelivr. The burnreceipt CLI stays offline.

## Supply chain

- Two runtime dependencies (`@resvg/resvg-js`, `@resvg/resvg-wasm`); everything else is bundled at build time from the lockfile.
- The first release is published by hand; every later one is published only from GitHub Actions (`release.yml`), with npm provenance.
