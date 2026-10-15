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
- Releases are meant to be published only from GitHub Actions, with npm provenance. No version has been published yet.
