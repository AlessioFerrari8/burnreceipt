# burnreceipt v0.2 — wrapped annuale/mensile + skill video: piano di implementazione

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `--year` e `--highlights` nella CLI, più un plugin Claude Code con la skill `wrapped` che scrive la storia e renderizza un MP4 9:16 con HyperFrames.

**Architecture:** La CLI (`src/`, offline) aggiunge due lettori (`stats-cache.json`, `history.jsonl`), una stima delle ore, l'aggregato annuale e l'estratto per la storia. Il plugin (`plugin/`, fuori dal pacchetto npm) contiene `SKILL.md`, due script Node senza dipendenze (`validate-story.mjs`, `build-video.mjs`) e il template HyperFrames. `build-video.mjs` genera la cartella del progetto video (durata calcolata dalle scene attive), poi la skill lancia `npx hyperframes render`.

**Tech Stack:** TypeScript, Node ≥ 20 (CLI), vitest, Biome, tsup; HyperFrames `0.10.20` (render, richiede Node ≥ 22.19 + FFmpeg + Chrome), Claude Code plugin marketplace.

**Spec:** `docs/superpowers/specs/2026-12-07-wrapped-video-skill-design.md`

## Global Constraints

- La CLI resta 100% offline: nessun codice di rete in `src/`; il test statico, `test/offline-dynamic.test.ts` e il job CI `offline` devono restare verdi. HyperFrames **non** entra in `package.json` né in `files`.
- Node ≥ 20 per la CLI; Node ≥ 22.19 solo per il render (lo controlla la skill).
- Numeri: solo da burnreceipt. Esatti, tranne `activeHours` annuale che porta sempre `estimated: true` e nel video "≈" + "stima".
- `history.jsonl` e `stats-cache.json` si leggono solo con `--year` o `--highlights` (`history.jsonl` anche con `--month`, solo timestamp, per i giorni cancellati). Il testo dei prompt solo con `--highlights`. Mai sulle immagini.
- Nomi progetto: alias "Project A" di default; nomi veri solo con `--include-names` (la skill lo passa dopo conferma).
- Formati interni di Claude Code: file assente, JSON rotto o `version` diversa da 5 → statistica omessa + riga in `warnings`, mai un errore fatale.
- Video: 1080×1920, 30 fps, MP4 H.264; annuale ~35-45 s, mensile ~20-25 s; nessuna musica inclusa.
- Commit: Conventional, inglese, corti, tipo con iniziale maiuscola (`Feat:`, `Fix:`, `Docs:`, `Chore:`), niente scope (abitudine del repo), nessun trailer AI.

## Review Focus

1. `history.jsonl` con righe senza `project` o con `timestamp` in secondi invece che ms → riga saltata e contata, nessun crash (Task 3).
2. Anno con zero prompt (`--year 2019`) → messaggio "No activity in 2019" ed exit 1, non un video vuoto (Task 5).
3. Story con un numero scritto a mano ("hai fatto 300 commit") → rifiutata dal validatore (Task 8).
4. Nome progetto con emoji/caratteri HTML (`<script>`, `&`) → escapato nel template video (Task 9).
5. Mese corrente con trascrizioni già cancellate a inizio mese → i prompt di quei giorni arrivano da `history.jsonl` (Task 6).

---

### Task 1: CI Windows verde

**Files:**
- Modify: `test/offline-dynamic.test.ts` (spawn con `--import`)
- Modify: `src/output.ts:24-39` (`removeCreatedDirs`)
- Test: `test/output.test.ts`, `test/offline-dynamic.test.ts`

**Interfaces:** nessuna nuova.

- [ ] **Step 1:** usare superpowers:systematic-debugging. Errori in CI (run `47897394538`): (a) `ERR_UNSUPPORTED_ESM_URL_SCHEME ... Received protocol 'c:'` e trap vuota → il percorso di `trap.mjs` passato a `node --import` va convertito con `pathToFileURL(p).href`; (b) `removes the --out folders it created when the write fails` lascia `a` → ipotesi: `mkdir` restituisce `firstCreated` in forma diversa da `resolve(outDir)` (8.3 `RUNNER~1` o maiuscole del drive), quindi `startsWith` fallisce. Verificare l'ipotesi loggando i due valori in un run CI su un branch, prima di correggere.
- [ ] **Step 2:** correzione minima: (a) `pathToFileURL`; (b) confronto su `await realpath()` di entrambi i lati (o normalizzazione case-insensitive su `win32`), secondo ciò che il log mostra.
- [ ] **Step 3:** `npm test` locale verde, push su branch, `gh run watch`: tutti i job verdi, Windows incluso.
- [ ] **Step 4:** commit `Fix: Windows paths in tests and cleanup`.

### Task 2: lettore di `stats-cache.json`

**Files:**
- Create: `src/sources/stats-cache.ts`
- Test: `test/stats-cache.test.ts`, fixture `test/fixtures/stats-cache.v5.json` (piccola, inventata)

**Interfaces:**
- Produces:
```ts
export interface StatsCache {
  dailyActivity: { date: string; messageCount: number; sessionCount: number; toolCallCount: number }[];
  dailyModelTokens: { date: string; tokensByModel: Record<string, number> }[];
  modelUsage: Record<string, { inputTokens: number; outputTokens: number; cacheReadInputTokens: number; cacheCreationInputTokens: number }>;
  totalSessions: number; totalMessages: number;
  longestSession: { sessionId: string; timestamp: string; duration: number; messageCount: number } | null;
  firstSessionDate: string | null;
  hourCounts: number[]; // 24 voci
}
export async function readStatsCache(claudeDir: string, warnings: string[]): Promise<StatsCache | null>
```

- [ ] **Step 1: test** `reads a v5 cache`: dalla fixture, `dailyActivity.length`, `hourCounts.length === 24` (chiavi stringa `'6'` → indice 6), `modelUsage['claude-sonnet-5'].outputTokens`. `returns null and warns on missing file / bad JSON / version 4` (tre casi, `warnings` contiene `stats-cache.json`). `drops malformed entries` (una voce `dailyActivity` con `messageCount: "x"` viene scartata, le altre restano).
- [ ] **Step 2:** eseguire `npx vitest run test/stats-cache.test.ts` → FAIL (modulo mancante).
- [ ] **Step 3:** implementare con `readFile` + `JSON.parse` + validazione campo per campo (stesso stile `isObj`/`str` di `src/adapters/claude-code.ts`).
- [ ] **Step 4:** test → PASS.
- [ ] **Step 5:** commit `Feat: Read stats-cache.json`.

### Task 3: lettore di `history.jsonl`

**Files:**
- Create: `src/sources/history.ts`
- Test: `test/history.test.ts`

**Interfaces:**
- Consumes: `splitLines` da `src/jsonl.ts`.
- Produces:
```ts
export interface HistoryEntry { ts: number; project: string; session: string | null; text?: string }
export interface HistoryRead { entries: HistoryEntry[]; skipped: number }
export async function readHistory(
  claudeDir: string,
  range: { sinceMs: number; untilMs: number },
  opts: { withText: boolean },
  warnings: string[],
): Promise<HistoryRead>
```

- [ ] **Step 1: test**: `keeps entries in [since, until)`; `text only when withText` (`entries[0].text === undefined` senza opzione); `skips lines without project or numeric timestamp and counts them` (Review Focus 1: `timestamp: 1777102249` in secondi → `< 1e12` → saltata); `drops harness lines` (testo che inizia per `[Request interrupted` o markup di `startsWithHarnessMarkup` → non conta come prompt); `missing file → empty + warning`.
- [ ] **Step 2:** run → FAIL.
- [ ] **Step 3:** implementare: lettura a blocchi con `splitLines`, `JSON.parse` per riga in try/catch, filtri sopra. `display` → `text` solo se `withText`.
- [ ] **Step 4:** run → PASS.
- [ ] **Step 5:** commit `Feat: Read prompt history`.

### Task 4: stima delle ore

**Files:**
- Create: `src/estimate-hours.ts`
- Test: `test/estimate-hours.test.ts`

**Interfaces:**
- Consumes: `activeGaps` da `src/active-time.ts`, `HistoryEntry`.
- Produces:
```ts
export const DEFAULT_TAIL_MS = 4 * 60_000;
export function estimateActiveMs(entries: HistoryEntry[], idleMs: number, tailMs: number): number
export function calibrateTailMs(
  entries: HistoryEntry[],
  exactByDay: Record<string, number>, // da Wrapped.rhythm.dayMs
  idleMs: number, tz: string,
): { tailMs: number; days: number }
```

- [ ] **Step 1: test**: `groups by session and sums gaps under idle, plus one tail per burst` (3 prompt a 0/2/4 min, idle 5 min, tail 4 min → 8 min); `a gap over idle starts a new burst with its own tail`; `entries without session are grouped by project`; `calibrate picks the tail that best matches exact days` (giorni sintetici dove la verità = burst + 6 min → `tailMs === 6*60_000`); `calibrate falls back to DEFAULT_TAIL_MS with fewer than 5 overlapping days`.
- [ ] **Step 2:** run → FAIL.
- [ ] **Step 3:** implementare. Calibrazione: prova `tailMs` da 0 a 30 min a passi di 1 min, sceglie quello che minimizza la somma degli errori assoluti per giorno sui giorni presenti in entrambe le fonti.
- [ ] **Step 4:** run → PASS.
- [ ] **Step 5:** commit `Feat: Estimate active hours from history`.

### Task 5: `--year` e aggregato annuale

**Files:**
- Modify: `src/cli.ts` (`CliConfig.periodKind` + `'year'`, `parseCli`, `HELP_TEXT`, `dryRunText`, `run`)
- Modify: `src/types.ts` (aggiunge `YearStats`, `Wrapped.year?: YearStats`)
- Create: `src/year.ts`, `src/persona-year.ts`
- Test: `test/cli-args.test.ts`, `test/year.test.ts`, `test/persona-year.test.ts`, `test/cli-run.test.ts`

**Interfaces:**
- Consumes: Task 2, 3, 4; `aggregate`, `streaks`, `projectAlias`.
- Produces:
```ts
export interface Estimated { value: number; estimated: true; exactMs: number; estimatedMs: number }
export interface YearStats {
  year: number;
  coverage: { history: { from: string | null; to: string | null }; statsCache: { from: string | null } | null; transcripts: { from: string; to: string } | null };
  activeMs: Estimated;
  activeDays: number; longestStreak: number;
  prompts: number; messages: number | null; sessions: number | null; toolCalls: number | null;
  dayPrompts: Record<string, number>;          // YYYY-MM-DD locale -> prompt
  hourPrompts: number[]; weekdayPrompts: number[]; // 24 e 7 voci (0 = lunedì)
  busiestDay: { date: string; prompts: number } | null;
  projects: { count: number; top: { name: string; prompts: number; activeDays: number; firstDay: string; lastDay: string }[] }; // top 5
  modelTokens: { model: string; family: ModelFamily; tokens: number }[];
  cost: { exactYearUsd: number | null; recentUsd: number | null; recentLabel: string | null };
  longestSession: { durationMs: number; messages: number; date: string } | null;
  persona: { title: string; reason: string };
}
export function buildYear(input: { year: number; tz: string; idleMs: number; includeNames: boolean; nowMs: number;
  history: HistoryEntry[]; cache: StatsCache | null; recent: Wrapped | null; prices: PriceTable }): YearStats
export function pickYearPersona(y: Omit<YearStats, 'persona'>): { title: string; reason: string }
```
`--year` in modalità `json`: stampa `Wrapped` degli ultimi 30 giorni di trascrizioni dentro l'anno (se ci sono) con `year` valorizzato; senza trascrizioni, un `Wrapped` minimo non va inventato: `recent: null` e il JSON è `{ app, period, year, warnings }`.

- [ ] **Step 1: test CLI**: `--year 2026` → `periodKind 'year'`, since = 1/1 00:00 locale, until = min(1/1 anno dopo, now); `--year 26` e `--year 2026-01` → errore leggibile; `--year` con `--month` → `Use only one of --days, --month, --year, --all.`
- [ ] **Step 2: test aggregato** (`test/year.test.ts`, dati sintetici): `activeDays`/`longestStreak` dai giorni con prompt; `dayPrompts` in fuso locale (prompt alle 23:30 UTC con `tz: 'Europe/Rome'` cade il giorno dopo); `exactMs` dai giorni coperti dalle trascrizioni + `estimatedMs` dagli altri, `value = exactMs + estimatedMs`; `projects.top` con alias senza `includeNames` e `basename(path)` con; `cost.exactYearUsd` valorizzato solo se `cache.firstSessionDate` ≥ 1/1 dell'anno, altrimenti `null` e `recentUsd = recent.cost.totalUsd`; `cache = null` → `messages/sessions/toolCalls = null` e warning.
- [ ] **Step 3: test persona annuale**: regole in ordine, prima che vale. Soglie (scelte a occhio, commentate nel file come in `persona.ts`): `Night Owl` se ≥ 25% dei prompt fra 00:00 e 04:59; `Weekend Warrior` se ≥ 40% sabato/domenica; `Streak Machine` se `longestStreak ≥ 30`; `Polyglot Builder` se `projects.count ≥ 15`; `Daily Driver` se `activeDays ≥ 200`; altrimenti `Steady Shipper`. `reason` con il numero che l'ha fatta scattare.
- [ ] **Step 4: test run** (`test/cli-run.test.ts`, fixture tree con `history.jsonl` + `stats-cache.json`): `--year 2026 --json` → JSON con `year.activeMs.estimated === true`; `--year 2019` senza attività → exit 1 e `No activity in 2019` (Review Focus 2); `--dry-run --year 2026` elenca anche `history.jsonl` e `stats-cache.json`.
- [ ] **Step 5:** run → FAIL.
- [ ] **Step 6:** implementare `parseCli`, `buildYear`, `pickYearPersona`, il ramo `year` di `run`. Aggiornare `HELP_TEXT` (`--year <YYYY>  a calendar year: history + /stats cache, hours estimated`) e il testo di `dryRunText` che oggi dice che `history` non viene mai letto.
- [ ] **Step 7:** `npm run lint && npm run typecheck && npm test` → verdi.
- [ ] **Step 8:** commit `Feat: Add --year wrapped`.

### Task 6: mensile con i giorni cancellati

**Files:**
- Modify: `src/cli.ts` (ramo `month`/`days`), `src/types.ts` (`Wrapped.prompts.fromHistory?: number`)
- Test: `test/cli-run.test.ts`

**Interfaces:** Consumes `readHistory` (Task 3).

- [ ] **Step 1: test** (Review Focus 5): fixture con trascrizioni solo dal 15 del mese e `history.jsonl` dal 1 → `--month` → `prompts.fromHistory` = prompt dall'1 al 14, `warnings` dice "1–14: prompts only (transcripts deleted)". Senza `history.jsonl` → nessun campo, nessun errore.
- [ ] **Step 2:** run → FAIL.
- [ ] **Step 3:** se `period.retentionLimited` è vero, leggere `history.jsonl` per i giorni prima di `firstEventMs` (solo timestamp, `withText: false`).
- [ ] **Step 4:** run → PASS.
- [ ] **Step 5:** commit `Feat: Fill deleted days from history`.

### Task 7: `--highlights`

**Files:**
- Create: `src/highlights.ts`
- Modify: `src/cli.ts` (flag `--highlights`, modalità `'highlights'` esclusiva con `--json/--dry-run/--list-files`)
- Test: `test/highlights.test.ts`, `test/cli-run.test.ts`

**Interfaces:**
- Consumes: `readHistory(..., { withText: true })`, `YearStats.projects.top` o i progetti del mese.
- Produces:
```ts
export const HIGHLIGHTS_MAX_BYTES = 15_000;
export const SNIPPET_CHARS = 200;
export interface Highlights {
  period: string;
  projects: { name: string; prompts: number; firstDay: string; lastDay: string; openers: string[] }[];
  busiestDay: { date: string; openers: string[] } | null;
}
export function buildHighlights(entries: HistoryEntry[], opts: { includeNames: boolean; tz: string; period: string }): Highlights
```

- [ ] **Step 1: test**: `openers are the first prompt of each session, cut at 200 chars with …`; `at most 5 projects and 8 openers each, longest sessions first`; `output JSON stays under 15 000 bytes` (input da 2000 sessioni lunghe → taglia openers finché ci sta); `drops slash commands and single-word prompts` (`/clear`, `ok`); `names are aliases unless includeNames`; `strips control characters` (riuso di `UNSAFE` da `term.ts` esportato).
- [ ] **Step 2:** run → FAIL.
- [ ] **Step 3:** implementare; `--highlights` stampa `JSON.stringify(h, null, 2)` su stdout, nessuna immagine.
- [ ] **Step 4:** test CLI: `--highlights --json` → `Use only one of --json, --highlights, --dry-run, --list-files.`; il README nella tabella privacy cita `--highlights` (testo nel Task 11).
- [ ] **Step 5:** `npm test` verde; commit `Feat: Add --highlights for the story`.

### Task 8: plugin, skill e validatore della storia

**Files:**
- Create: `.claude-plugin/marketplace.json`, `plugin/.claude-plugin/plugin.json`, `plugin/skills/wrapped/SKILL.md`, `plugin/skills/wrapped/scripts/validate-story.mjs`, `plugin/skills/wrapped/story.example.json`
- Modify: `biome.json` e `vitest.config.ts` (includere `plugin/`), `package.json` `files` invariato
- Test: `test/plugin/validate-story.test.ts`

**Interfaces:**
- Produces (contratto di `story.json`):
```ts
type SceneId = 'intro' | 'hours' | 'map' | 'project' | 'top3' | 'wildest' | 'habits' | 'models' | 'persona' | 'note' | 'receipt';
interface Story { version: 1; period: 'year' | 'month'; lang: string; hiddenProjects: string[];
  scenes: { id: SceneId; title: string; line: string; skip?: boolean }[] }
export function validateStory(story: unknown, stats: object): { ok: true } | { ok: false; errors: string[] }
```
Scene del mensile: `intro, hours, map, project, habits, persona, receipt`.

- [ ] **Step 1: test**: `accepts the example story against the demo stats`; `rejects unknown scene ids and duplicates`; `rejects title > 40 or line > 90 chars`; `rejects digits outside placeholders` (Review Focus 3: `"300 commit"` → errore che cita la scena); `rejects placeholders that do not resolve in stats` (`{{year.nope}}`); `requires intro and receipt, never skipped`.
- [ ] **Step 2:** run → FAIL.
- [ ] **Step 3:** implementare `validate-story.mjs` (ESM, zero dipendenze, esporta `validateStory`, e da riga di comando `node validate-story.mjs story.json stats.json` stampa errori ed esce 1).
- [ ] **Step 4:** scrivere i manifest: `marketplace.json` `{ "name": "burnreceipt", "owner": { "name": "Alessio Ferrari" }, "plugins": [{ "name": "burnreceipt", "source": "./plugin", "description": "Your coding-agent year, told as a video." }] }`; `plugin.json` con `name`, `version: "0.2.0"`, `description`, `repository`.
- [ ] **Step 5:** scrivere `SKILL.md`. Frontmatter `name: wrapped`, `description` che fa scattare la skill su "wrapped", "my year with Claude", "wrapped di novembre". Corpo, in ordine: periodo (default anno in corso; mese se nominato); `npx -y burnreceipt@0.2.0 --year <Y> --json > stats.json` (o `--month`); `--highlights`; mostrare all'utente i nomi dei progetti top e chiedere quali nascondere → `hiddenProjects`, poi rilanciare con `--include-names`; scrivere `story.json` nella lingua dell'utente con i tre registri (🎉 `intro hours map models`, 😏 `wildest habits persona`, 🧾 `project top3 note receipt`), mai cifre a mano; `validate-story.mjs` finché ok; `build-video.mjs` (con `--audio <file>` se l'utente ne dà uno); controlli render (`node --version` ≥ 22.19, `npx -y hyperframes@0.10.20 doctor --json` → `.ok`), `HYPERFRAMES_NO_TELEMETRY=1`; render; fallback senza Chrome/FFmpeg = PNG di burnreceipt + cosa installare; risposta finale: percorso MP4, 2-3 righe di storia, una didascalia da postare.
- [ ] **Step 6:** `claude plugin validate .` (o `/plugin validate`) → nessun errore; test → PASS.
- [ ] **Step 7:** commit `Feat: Add wrapped skill and story validator`.

### Task 9: template video e `build-video.mjs`

**Files:**
- Create: `plugin/skills/wrapped/template/` (`index.html` generato, `scenes/<id>.html` × 11, `styles.css`, `fonts/` copiati da `fonts/`), `plugin/skills/wrapped/scripts/build-video.mjs`
- Test: `test/plugin/build-video.test.ts`

**Interfaces:**
- Consumes: `Story` (Task 8), JSON di `--year/--month --json` (Task 5).
- Produces:
```ts
export const SCENE_SECONDS: Record<SceneId, number>; // anno: intro 3, hours 4, map 4, project 5, top3 4, wildest 4, habits 4, models 4, persona 4, note 4, receipt 5 = 45 s
export const SCENE_SECONDS_MONTH: Partial<Record<SceneId, number>>; // mese: intro 2, hours 3, map 3, project 4, habits 3, persona 3, receipt 5 = 23 s
export function formatValue(path: string, stats: object, lang: string): string // Intl, "≈ " se estimated
export async function buildVideo(opts: { story: Story; stats: object; outDir: string; audio?: string }): Promise<{ dir: string; durationS: number }>
```

- [ ] **Step 1: test**: `duration is the sum of non-skipped scenes` (anno tutto attivo = 45 s, mese = 23 s, anno senza `top3` = 41 s); `audio option copies the file and adds an <audio> clip trimmed to the duration` (spec §2: video muto salvo file dell'utente); `index.html has data-width 1080, data-height 1920 and the computed data-duration`; `placeholders are filled with Intl formatting in story.lang` (`it`: `1.234`; `en`: `1,234`); `estimated hours render as "≈ 412 h" plus the "estimate"/"stima" label`; `hidden projects become aliases`; `names are HTML-escaped` (Review Focus 4: progetto `<b>&` → `&lt;b&gt;&amp;`); `writes only inside outDir`.
- [ ] **Step 2:** run → FAIL.
- [ ] **Step 3:** implementare `build-video.mjs` (zero dipendenze): copia `template/` in `outDir`, scrive `stats.json`/`story.json` risolti, genera `index.html` con un host per scena attiva (`data-start` cumulativo, `data-duration` da `SCENE_SECONDS`).
- [ ] **Step 4:** scrivere le scene seguendo la skill `/hyperframes` (leggerla prima: formato, `lint`, `check`, `snapshot`). Identità: carta termica `#f4f1ea`, inchiostro `#1a1a1a`, JetBrains Mono / Space Grotesk; scene "festa" su colori pieni presi dalla palette di `src/render/theme.ts`; `hours` con conteggio che sale; `map` heatmap che si riempie per settimane; `receipt` stampa riga per riga e strappo a zigzag (riuso dell'idea di `zigzagPoints`). Nessuna scena "titolo centrato su sfumatura".
- [ ] **Step 5:** con stats demo (`burnreceipt --demo --json` adattato, vedi Task 10): `npx -y hyperframes@0.10.20 lint` e `check --json` senza errori; `snapshot` a metà di ogni scena e guardare i PNG.
- [ ] **Step 6:** test → PASS; commit `Feat: Add wrapped video template`.

### Task 10: demo end-to-end e render vero

**Files:**
- Modify: `src/demo.ts` (dati demo anche per `year`), `src/cli.ts` (`--demo --year`)
- Create: `plugin/skills/wrapped/story.demo.json`
- Test: `test/demo.test.ts`

**Interfaces:** Consumes Task 5, 8, 9.

- [ ] **Step 1: test**: `--demo --year 2026 --json` → `year` presente, deterministico con `--seed`, nessun file letto.
- [ ] **Step 2:** run → FAIL; implementare; run → PASS.
- [ ] **Step 3:** render demo: `build-video.mjs` + `npx -y hyperframes@0.10.20 render --quality delivery -o docs/assets/wrapped-demo.mp4`; `ffprobe` → 1080×1920, durata = `durationS` ± 0,1 s. Estrarre 6 fotogrammi e guardarli.
- [ ] **Step 4:** render sui dati veri di Alessio (`--year 2026`), **fuori dal repo** (`~/Videos/burnreceipt/`), e mostrarlo ad Alessio. Non committare il video vero.
- [ ] **Step 5:** commit `Feat: Add year demo and demo video` (solo il demo MP4 e `story.demo.json`; MP4 < 5 MB, altrimenti GIF/WebM).

### Task 11: README, versione, release

**Files:**
- Modify: `README.md`, `SECURITY.md`, `src/constants.ts` (`VERSION = '0.2.0'`, `APP_TAGLINE`), `package.json` (`version`, `description`, `keywords`)

- [ ] **Step 1:** README: in alto il video demo; sezione "Wrapped video (Claude Code skill)" con le 2 righe di installazione del plugin; tabella privacy aggiornata: `--year` legge `history.jsonl` (solo orari) e `stats-cache.json`; `--highlights` legge il testo dei prompt e **lo passa al tuo agente**; "numbers offline, story written by your own agent". Sezione ore: "yearly hours are an estimate".
- [ ] **Step 2:** `npm run lint && npm run typecheck && npm test && npm run build` verdi; `npm pack --dry-run` non contiene `plugin/` né `docs/`.
- [ ] **Step 3:** commit `Feat: Prepare v0.2.0`; push; CI tutta verde.
- [ ] **Step 4 (Alessio):** `npm login`, `npm publish --access public` dalla cartella (primo publish), poi su npmjs.com "Trusted publisher" → GitHub `AlessioFerrari8/burnreceipt`, workflow `release.yml`. Da lì i tag `v*` pubblicano da soli.
- [ ] **Step 5:** tag `v0.2.0` + release GitHub con il video demo.
