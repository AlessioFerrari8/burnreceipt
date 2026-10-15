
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
