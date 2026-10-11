# burnreceipt (ex AgentWrapped_AI) — spec di design

Data: 2026-10-11 · Stato: da approvare

> Nome di lavoro: **burnreceipt** (vedi §3). Vive in un'unica costante `APP_NAME` in `src/constants.ts`; il nome della cartella `AgentWrapped_AI` è solo storico.

## 1. Obiettivo e successo

Una CLI open source che legge i transcript locali di Claude Code e produce lo **scontrino (receipt) del tuo mese con l'agente**: un'immagine condivisibile in stile scontrino termico, più un riepilogo utile nel terminale e un `--json`. Tutto **offline**: zero chiamate di rete, verificabile.

**Successo (entro il 2026-10-31, Stardance):**

- Primario: >= 25 stelle GitHub (Virality Bonus). Stretch: 100 (vedi §14, stima onesta: 25-60).
- `npx burnreceipt` stampa il riepilogo e scrive le immagini in < 10 s su un mese tipico (~600 MB di transcript).
- Un utente senza account, senza rete e senza leggere il codice capisce cosa viene letto (`--dry-run`) e cosa compare sull'immagine (`--json`).
- Il codice è abbastanza piccolo e leggibile da essere riscritto a mano da uno studente (vincolo di design, vedi §5.1).

**Fuori scope v1:** altri agenti (Codex, Gemini, OpenCode, Cursor; solo l'interfaccia adapter è pronta), classifiche/percentili/server, upload di qualunque tipo, analisi di testo libero (frasi arbitrarie, parolacce), lettura di `stats-cache.json` / `history.jsonl`, anteprima inline dell'immagine nel terminale (iTerm2/Kitty), binario standalone per chi non ha Node, localizzazione (le card sono in inglese), i18n dei numeri oltre `Intl` di base.

## 2. Differenziazione e posizionamento

**One-liner (README e post):** *"Your coding-agent month, itemized as a receipt. 100% offline: no account, no upload, no LLM calls. Prove it with `--dry-run`."*

| | burnreceipt | agentwrapped.com (Merge) | ccusage / CodeBurn / tokscale | cc-wrapped & cloni |
|---|---|---|---|---|
| Rete a runtime | **Zero, testato in CI** | carica statistiche "anonimizzate", leaderboard | locale (tokscale: leaderboard) | locale, vario |
| Artefatto condivisibile | **Scontrino riconoscibile + card attività** | recap web, persona | nessuno | slide generiche |
| Periodo di default | **30 giorni** (allineato alla retention dei transcript) | "wrapped" annuale/stagionale | giorno/sessione/blocchi 5h | anno (spesso vuoto) |
| Utilità | tabella terminale, `--json`, costo API-equivalente, tool/modelli | media | **alta (è il loro punto)** | bassa |
| Privacy di default | progetti/path/prompt/MCP anonimi o omessi | n/d | n/d | spesso non curata |
| Agenti | Claude Code (v1), interfaccia per altri | 15+ | molti | 1-2 |

Cosa NON proviamo a fare: battere ccusage sul tracking del costo o Merge sul numero di agenti. Il nostro terreno: **fiducia (offline verificabile) + un formato visivo memorabile + numeri che fanno discutere** (modello della prima nota di CodeBurn: un numero sorprendente nel primo commento). Il termine "Wrapped" non compare nel nome né nel marketing, salvo come menzione descrittiva ("like a Wrapped, but a receipt").

## 3. Nome

Verifiche eseguite il 2026-10-11: npm = `https://registry.npmjs.org/<nome>` (404 = libero), PyPI = `pypi.org/pypi/<nome>/json` (404 = libero), GitHub = `gh api search/repositories?q=<nome>+in:name` (n. repo con quel nome nel titolo).

| Candidato | npm | PyPI | GitHub repo (nome) | Giudizio |
|---|---|---|---|---|
| `agentreceipt` | libero | libero | 10 (max 2 stelle; significato diverso: audit/prove verificabili di azioni dell'agente) | collisione semantica con "receipt = audit trail", SEO confusa |
| `tokenreceipt` | libero | libero | 0 | chiaro, ma stretto (solo token) e un po' lungo |
| **`burnreceipt`** | **libero** | **libero** | **0** | **breve, evocativo ("token burn" è già il linguaggio del settore), il formato è nel nome** |
| `agentslip` | libero | libero | 0 repo (1 utente omonimo) | "slip" = errore/scivolone, ambiguo |
| `promptslip` | libero | libero | 0 | simpatico ma il costo/token non c'è, "prompt" è fuorviante (non leggiamo i prompt) |

Scartati per collisione: `agentwrapped` (npm occupato da Merge), `agent-wrapped` (15 repo + stessa pronuncia di Merge), `claude-wrapped` (npm+PyPI occupati, e vietato dal marchio), `agent-receipt` / `tokentab` (npm e PyPI occupati), `agentbill` (occupato), `runreceipt` (PyPI occupato).

**Scelta: `burnreceipt`.** Comando: `npx burnreceipt`. Nessun riferimento a Claude/Anthropic/Spotify nel nome o nel logo; nel testo: "works with Claude Code. Not affiliated with Anthropic." Prima di pubblicare 0.0.1 rifare i tre check (può cambiare in 10 giorni) e riservare subito il nome su npm con una 0.0.1 vuota (serve anche per il trusted publishing, §13). Rinominare il repo GitHub in `burnreceipt`.

Rinominare = cambiare `APP_NAME`/`APP_TAGLINE`/`REPO_URL` in `src/constants.ts`, `package.json` (`name`, `bin`) e README. Nessun'altra stringa hardcoded (un test fa grep del nome fuori da `constants.ts`, README e package.json).

## 4. Stack

- TypeScript (strict), Node >= 20, ESM, un solo file `dist/cli.mjs` con tsup/esbuild (shebang, `platform: node`, `target: node20`, minify, tutto bundled tranne `@resvg/resvg-js`).
- Render: `satori` (albero di elementi -> SVG) + `@resvg/resvg-js` (SVG -> PNG); fallback automatico a `@resvg/resvg-wasm` (file `.wasm` dentro il pacchetto, +2.5 MB) se il binding nativo non si carica. Si emettono sempre anche SVG e un `report.html` autosufficiente.
- Terminale: `picocolors` + helper scritti a mano (barre a blocchi, box). Argomenti con `node:util parseArgs` (nessuna dipendenza).
- Test: `vitest`. Lint/format: `@biomejs/biome`.
- Dipendenze runtime (4): `satori`, `@resvg/resvg-js`, `@resvg/resvg-wasm`, `picocolors`. Niente `ink`, `react`, `chalk`, `commander`, sqlite, emoji.
- Niente emoji nelle card (uno scontrino termico non le ha): si evita tutto il problema dei font emoji e di `graphemeImages`. `loadAdditionalAsset` di satori viene impostato a una funzione che ritorna `[]` per garantire che non si tenti mai di scaricare nulla.
- Commenti nel codice e README in inglese. Spec in italiano.

## 5. Architettura

```
 discover ──► parse ──► aggregate ──► render ──► output
 (file list)  (events)   (Wrapped)    (SVG/PNG/HTML)  (disk, terminal, --json)
   │            │            ▲
   └ AgentAdapter┘            └─ funzione pura, nessun I/O
```

Una pipeline lineare, un modulo per stadio, nessuno stato globale.

### 5.1 Regole di leggibilità (per la riscrittura a mano)

- Pochi file, uno per concetto. Funzioni pure per tutto ciò che è calcolo; I/O solo in `adapters/`, `render/png.ts`, `output.ts`, `cli.ts`.
- Niente classi tranne dove serve davvero (nessuna), niente generics complessi, niente decorator, niente "framework" interni. Le opzioni sono un oggetto piano.
- Il testo della card è una lista di stringhe a larghezza fissa (40 colonne), non un layout calcolato: la funzione `receiptLines(w: Wrapped): string[]` è testabile senza render.
- Ogni file ha in cima un commento "what / why" di 3-5 righe. Ogni costante magica ha un commento con l'origine (es. soglia 5 minuti).

### 5.2 Struttura

```
burnreceipt/
  package.json  tsconfig.json  tsup.config.ts  biome.json  vitest.config.ts
  src/
    constants.ts          # APP_NAME, REPO_URL, defaults (idle 5 min, 30 days)
    types.ts              # Event, Wrapped, Options, AgentAdapter (tutti i tipi)
    cli.ts                # parseArgs + orchestrazione (unico posto con process.exit)
    jsonl.ts              # splitLines(file) : AsyncIterable<string>, split su 0x0A
    adapters/claude-code.ts   # discover + read -> Event (dedup, filtri, contatori)
    vocab.ts              # liste fisse di parole per i contatori
    aggregate.ts          # (Event[], Options) -> Wrapped        [pura]
    active-time.ts        # gap-based, [pura]
    persona.ts            # regole -> titolo, [pura]
    prices.ts             # tabella prezzi datata + calcolo costo, [pura]
    demo.ts               # generatore di eventi finti con seed (--demo)
    render/
      h.ts                # helper h(type, style, ...children) per gli alberi satori
      theme.ts            # colori, dimensioni, font
      receipt.ts          # receiptLines() [pura] + receiptCard() (albero satori)
      activity.ts         # card attività (heatmap + ore)
      png.ts              # satori -> svg -> resvg-js | resvg-wasm
      html.ts             # report.html autosufficiente
    term.ts               # riepilogo a colori (picocolors)
    output.ts             # scrittura file in --out
    open.ts               # --open (unico file con child_process)
  fonts/                  # JetBrains Mono 400/700, Space Grotesk 700 (+ licenze OFL)
  test/                   # vedi §11
  .github/workflows/{ci,release}.yml
```

~16 file sorgente, obiettivo < 1500 righe totali.

### 5.3 Interfaccia adapter

```ts
export interface AgentAdapter {
  id: string;                       // 'claude-code'
  displayName: string;              // 'Claude Code'
  /** List the files this adapter WOULD read (no content access). Powers --dry-run/--list-files. */
  discover(opts: DiscoverOptions): Promise<SourceFile[]>;
  /** Stream normalized events from one file. Must never yield raw text. */
  read(file: SourceFile): AsyncIterable<Event>;
}
export interface SourceFile { path: string; size: number; mtimeMs: number; projectKey: string; isSubagent: boolean }
export interface DiscoverOptions { configDir: string; sinceMs: number }
```

Il confine di privacy è l'adapter: **il testo grezzo non esce mai da `read()`**. Gli eventi contengono solo numeri, nomi di tool, estensioni, hash e contatori a vocabolario fisso. `aggregate` e `render` non vedono mai testo. Un secondo agente (Gemini CLI JSON, documentato come v2 in `README` e `docs/ADAPTERS.md` futuro) implementa le stesse due funzioni.

## 6. Modello dati

```ts
// ---- types.ts (extract) ----
export type CounterId = 'continue' | 'yes' | 'please' | 'thanks' | 'interrupt' | 'absolutelyRight';

/** Normalized event. Every kind carries ts (epoch ms, UTC) and session. */
export type Event =
  | { kind: 'tick';   ts: number; session: string }                 // any timestamped line not covered below: feeds active time only
  | { kind: 'usage';  ts: number; session: string; project: string; sidechain: boolean; model: string;
      input: number; output: number; cacheWrite5m: number; cacheWrite1h: number; cacheRead: number;
      thinkingMs?: number }                                          // ONE per message.id (deduped, max-output line)
  | { kind: 'tool';   ts: number; session: string; project: string; sidechain: boolean;
      name: string;                                                  // normalized: Task -> Agent; mcp__srv__x -> 'mcp'
      mcpServer?: string; fileExt?: string; fileKey?: string;        // fileKey = short hash of path, never the path
      linesAdded?: number; linesRemoved?: number }
  | { kind: 'toolResult'; ts: number; session: string; isError: boolean; tool?: string }
  | { kind: 'prompt'; ts: number; session: string; project: string; chars: number; words: number;
      counters: Partial<Record<CounterId, number>> }                // human prompt only, rule in §7 stat 10
  | { kind: 'phrase'; ts: number; session: string; counters: Partial<Record<CounterId, number>> } // assistant text -> absolutelyRight
  | { kind: 'apiError'; ts: number; session: string; status?: number };  // <synthetic> lines

export interface Options {
  sinceMs: number; untilMs: number;     // period [since, until)
  idleMs: number;                       // default 300_000
  tz: string;                           // IANA, default system; tests use 'UTC'
  includeNames: boolean;                // opt-in: project and MCP names
  planUsdPerMonth?: number;             // --plan
  prices?: PriceTable;                  // override
}

export interface SessionStats {
  id: string; project: string;          // project = anonymized alias unless includeNames
  startMs: number; endMs: number;
  activeMs: number;                     // gap-based within the session
  prompts: number; outputTokens: number; toolCalls: number;
}

export interface Wrapped {
  app: { name: string; version: string };
  period: { sinceMs: number; untilMs: number; label: string; firstEventMs: number | null; retentionLimited: boolean };
  source: { files: number; lines: number; skippedLines: number; bytes: number };
  activeMs: number;                     // global union timeline
  wallClockMs: number;
  sessions: { count: number; longest: SessionStats | null; medianActiveMs: number };
  prompts: { count: number; medianChars: number; typedChars: number };
  tokens: { input: number; output: number; cacheWrite: number; cacheRead: number; outputPerTypedToken: number | null };
  models: { family: string; share: number; output: number; costUsd: number | null }[];   // family: opus|sonnet|haiku|other
  cost: { totalUsd: number; unpricedTokens: number; priceTableDate: string; vsPlan: number | null };
  tools: { top: { name: string; calls: number }[]; total: number; errorRate: number;
           mcp: { servers: number; calls: number; names?: string[] } };   // names only with includeNames
  subagents: { calls: number; share: number };                              // share of assistant output tokens run by sidechains
  edits: { linesAdded: number; linesRemoved: number; files: number; languages: { ext: string; share: number }[] };
  rhythm: { hourMs: number[24]; weekdayMs: number[7]; dayMs: Record<string, number>;   // 'YYYY-MM-DD' local
            busiestHour: number; busiestDay: string; lateNightSessions: number;
            longestStreak: number; currentStreak: number; activeDays: number };
  counters: Record<CounterId, number>;
  apiErrors: { total: number; rateLimits: number };
  projects: { count: number; top?: { name: string; activeMs: number }[] };  // top only with includeNames
  persona: { title: string; reason: string };
  warnings: string[];
}
```

`aggregate(events, opts): Wrapped` è pura e deterministica (stessi eventi + opts = stesso JSON byte per byte; niente `Date.now()` dentro).

## 7. Statistiche v1

12 statistiche. Tag: **RELIABLE** = deterministico dal transcript; **APPROXIMATE** = definizione/euristica da dichiarare in README e nella card (marcatore `~`).

Regole comuni (parser): split su `\n` (Buffer 0x0A, mai `readline`: bug U+2028), `JSON.parse` in `try/catch` per riga (riga rotta o ultima riga troncata = `skippedLines++`), ogni campo opzionale, tipi sconosciuti ignorati. Dedup `assistant` per `message.id` (fallback `requestId`) tenendo la riga con `output_tokens` massimo; blocchi `tool_use` dedupati per `tool_use.id`; modello `<synthetic>` escluso dai token e contato come `apiError`. Eventi con `ts` fuori periodo scartati. Sub-agent inclusi (`isSidechain` / cartella `subagents/`).

| # | Statistica | Definizione e algoritmo | Tag | Privacy |
|---|---|---|---|---|
| 1 | **Active time** | Timeline globale di tutti i timestamp (tutti gli eventi, anche sub-agent e `tick`), ordinata (esistono righe fuori ordine); somma dei gap <= `idleMs` (default 5 min, `--idle <min>`). Il primo evento di un blocco vale 0. Si mostra anche il `wallClock` (ultimo - primo) nel JSON. Union globale = le sessioni parallele non si sommano due volte | APPROXIMATE | solo numeri |
| 2 | **Sessions + longest** | Sessioni = `sessionId` distinti. Per sessione: active time gap-based con la stessa soglia. "Longest" = max active time (non il wall span: 40 h di wall span sono quasi tutte inattività). Mediana active per sessione | RELIABLE (con definizione) | progetto della longest anonimo (alias "Project A") |
| 3 | **Tokens** | Somma su eventi `usage` deduplicati: `input`, `output`, `cacheWrite` (5m+1h), `cacheRead`. Mostrati SEPARATI: i `cacheRead` (miliardi) non si fondono col totale o il numero sembra assurdo. Confronto umano: `output / 780_000` = "copie di Guerra e pace (solo output)" | RELIABLE | solo numeri |
| 4 | **API-equivalent cost** | Per evento `usage`: `input*pIn + output*pOut + cw5m*pCw5 + cw1h*pCw1 + cacheRead*pCr` (prezzi per MTok dalla tabella per famiglia di modello, §7.1). Modello non in tabella = tokens in `unpricedTokens`, mostrati ("N tokens unpriced"). Sempre etichettato "API-equivalent estimate, not a bill". Con `--plan <usd>`: `vsPlan = cost / plan` ("7.8x your plan") | APPROXIMATE | solo numeri |
| 5 | **Model mix** | Quota di token di output per famiglia (`opus`/`sonnet`/`haiku`/`other`, match per sottostringa del nome modello) | RELIABLE | nomi modello pubblici: ok |
| 6 | **Top tools** | Conteggio `tool_use` deduplicati per nome normalizzato (`Task`==`Agent`); MCP raggruppati in "MCP" per prefisso `mcp__<server>__`. Top 5 + totale. Errore tool = `tool_result.is_error` / totale risultati | RELIABLE | nomi dei server MCP **omessi** (solo "N servers, M calls"); i nomi solo con `--include-names` |
| 7 | **Subagents** | Chiamate `Agent`/`Task` + quota dell'output prodotta da righe sidechain ("N% of the tokens were written by subagents") | RELIABLE | tipo/prompt del sub-agent non letti |
| 8 | **Rhythm** | Fuso orario locale (`--tz`). `hourMs[24]` e `weekdayMs[7]` = active time attribuito all'ora/giorno di inizio del gap. `busiestHour`, `busiestDay`. **Late-night sessions** = sessioni il cui primo prompt umano cade tra 00:00 e 04:59. **Streak** = giorni consecutivi con >= 1 prompt umano (`longestStreak` nel periodo, `currentStreak` solo se include oggi/ieri). `dayMs` alimenta la heatmap | RELIABLE | solo numeri |
| 9 | **Edits** | Da input di `Edit`/`Write`/`MultiEdit`/`NotebookEdit`: righe aggiunte = newline di `new_string`/`content`, rimosse = newline di `old_string` (conta le righe dell'input, i testi non escono dall'adapter); preferire `structuredPatch` se presente. `files` = `fileKey` distinti. **Languages** = estensione di `file_path` (mappa ext -> linguaggio, solo codice; .md/.json/.yml in "other" o esclusi), top 5 per quota. Le modifiche via Bash (sed, git, generatori) sono invisibili: lo si scrive sulla card (`~`) | APPROXIMATE | path mai in output (solo estensione + hash) |
| 10 | **Human prompts** | Riga `user` con: `!isSidechain`, `!isMeta`, `!isCompactSummary`, contenuto stringa o lista con soli `text`/`image` (nessun `tool_result`), `origin.kind` assente o `human`, testo che non inizia con markup harness (`<task-notification>`, `<local-command-`, `<command-name>`, `<bash-input>`, `[Request interrupted`). Si registrano solo `chars`, `words` e i contatori (stat 11). Si riporta la **mediana** (coda lunga), non la media. `outputPerTypedToken` = `output / (typedChars/4)` ("the model wrote 38x more than you") | APPROXIMATE | testo letto in memoria dall'adapter e scartato subito; esce solo lunghezza |
| 11 | **Habit counters** | Vocabolario fisso in `src/vocab.ts` (nel repo, ispezionabile). Prompt umani normalizzati (lowercase, trim, punteggiatura finale tolta): `continue` = prompt intero in {continue, go on, keep going, proceed, next}; `yes` = prompt intero in {yes, y, ok, okay, sure, do it, go ahead, lgtm}; `please` e `thanks` = occorrenze di parola intera (`please`; `thanks`/`thank you`). Testo assistant: `absolutelyRight` = occorrenze regex `/you['’]re absolutely right/i`. `interrupt` = prompt che inizia con `[Request interrupted`. Mai frasi arbitrarie | APPROXIMATE | **solo conteggi di parole di una lista fissa**; niente top-frasi, niente parolacce in v1 |
| 12 | **Rate limits + persona + progetti** | `apiErrors` = righe `<synthetic>` con `isApiErrorMessage` (429 = rate limit). **Persona** = titolo da regole in ordine, prima che scatta (§7.2). **Projects** = numero di cartelle `projects/*` distinte con attività nel periodo | RELIABLE (errori, progetti), regola fissa (persona) | nomi progetto **solo** con `--include-names`; di default "Project A, B..." per attività decrescente |

### 7.1 Tabella prezzi

`src/prices.ts` esporta `PRICES: { date: string; models: Record<family, {in,out,cw5m,cw1h,cr}> }` in USD per MTok, con la data dello snapshot, mostrata sulla card ("prices as of 2026-10"). Match per famiglia (`opus`, `sonnet`, `haiku`) con prefisso/sottostringa, così i nuovi id (`claude-opus-5-5`, ...) funzionano senza release. **I valori numerici vanno copiati da fonte ufficiale (pagina prezzi) in M1, non da memoria**; ogni riga ha un commento con URL e data. `--prices file.json` sostituisce/estende la tabella (stessa forma). Moltiplicatori `speed`/fast-mode e prezzi di modelli non in tabella: ignorati, finiscono in `unpricedTokens`/nota. Cross-check (non usato nel codice): in M1 confrontare il totale con `cost-state.totalCostUSD` su un transcript reale a mano, scarto atteso 1-10%.

### 7.2 Persona (regole, prima che scatta)

1. **Night Owl**: >= 25% dell'active time tra 00:00 e 04:59.
2. **Conductor**: subagent share >= 40% oppure >= 1 chiamata `Agent` ogni 5 prompt.
3. **Marathoner**: la sessione più lunga >= 4 h di active time.
4. **Weekend Warrior**: >= 40% dell'active time sab/dom.
5. **Sprinter**: mediana active per sessione < 10 min e >= 30 sessioni.
6. **Steady Hand**: default.

Titolo + una riga di motivazione ("62% of your active time was after midnight"); le soglie sono costanti commentate in `persona.ts`.

## 8. Design visivo

### 8.1 Decisione: formato firma = **scontrino termico**, non slide

Valutazione: slide generiche 1080x1920 sono il formato di ogni clone (e di Merge); non sono riconoscibili in un feed. Lo scontrino (Receiptify: >1M di usi, formato-meme) è **immediatamente riconoscibile**, si presta a un layout a righe (quindi semplice da generare e riscrivere: stringhe a larghezza fissa), comunica "itemizzato, onesto, locale", e il prezzo totale è il numero che fa discutere. Rischio: meno spettacolare di una slide animata; lo mitighiamo con la sfondo scuro/gradiente del PoC e il numero eroe in gradiente. **Decisione: 3 immagini**, tutte generate dallo stesso `render/`:

| File | Dimensioni | Contenuto |
|---|---|---|
| `receipt.png` | 1080x1920 | Lo scontrino completo (la card da condividere, per Stories/X) |
| `receipt-compact.png` | 1080x1350 | Stesso componente, solo righe principali (feed X/LinkedIn/README) |
| `activity.png` | 1080x1350 | Card attività: heatmap dei giorni + istogramma per ora + streak |

Ognuna esce anche come `.svg`; `report.html` incorpora le tre SVG inline, con pulsante "Download PNG" (`<canvas>`, i font sono già path), la tabella dei numeri e il disclaimer.

### 8.2 Palette e tipografia

- Sfondo: gradiente verticale `#0D0B1A -> #2E1054` (come PoC), nessun arancione di Claude. Accenti: gradiente `#F0ABFC -> #67E8F9` per il numero eroe; timbro rosso `#E11D48` per la riga TOTAL.
- Carta: `#F4F1E8`, inchiostro `#17161A`, grigio inchiostro `#6B6872`. Bordi superiore/inferiore a zig-zag (inline `<svg>` polygon). Ombra della carta: `boxShadow` blur **<= 24 px** (blur grandi costano 2 s in resvg); nessun altro blur.
- Font (OFL, TTF/WOFF latin, **non WOFF2**, caricati con `new URL('../fonts/..', import.meta.url)`): **JetBrains Mono 400/700** (corpo scontrino, colonne a larghezza fissa), **Space Grotesk 700** (numero eroe, testo esterno). Licenze in `fonts/`.
- Regole PoC: solo flexbox; `boxSizing: 'border-box'` su ogni elemento dimensionato; nessun `loadSystemFonts` (resvg `loadSystemFonts: false`).

### 8.3 Contenuto dello scontrino (`receipt.png`)

Carta 800 px di larghezza centrata, corpo mono 28 px = 40 colonne (~672 px). Ogni riga è una stringa da `receiptLines(w)`; `.` come riempitivo tra etichetta e valore. Esempio (dati inventati):

```
        B U R N R E C E I P T
      your agent month, itemized
  ----------------------------------------
  PERIOD     2026-09-12 .. 2026-10-11
  ORDER NO   A94F-3C21
  CASHIER    NIGHT OWL
  ----------------------------------------
  QTY  ITEM                       AMOUNT
  118  Sessions (longest 6h12m)
   ~   Active time               70h 36m
  543  Prompts you typed (med 58 ch)
  11.7M Output tokens
  2.97B Cache reads (reused context)
  21.2k Tool calls (Bash Edit Read)
  375  Subagent calls
  +158k Lines added (~)             -9.4k
  ----------------------------------------
   87  "continue"
   41  "you're absolutely right"
    5  Rate limits hit
  ----------------------------------------
  SUBTOTAL  opus 61% sonnet 33% haiku 6%
  API-EQUIV. VALUE (est.)      $1,552.00
  YOUR PLAN                      $200.00
  VALUE / PLAN                      7.8x
  ========================================
  TOTAL                        $1,552.00
  ========================================
  ||| |||| | ||| ||||| || ||| | |||| |||
        THANK YOU, COME AGAIN
        npx burnreceipt
  100% offline. Not affiliated with Anthropic.
```

- Righe `YOUR PLAN` e `VALUE / PLAN` solo con `--plan`. Se `unpricedTokens > 0` compare `+ N tokens unpriced`.
- `ORDER NO` = primi 8 hex di SHA-1 del JSON dell'aggregato (decorativo e riproducibile). Il **barcode** è una riga di ~60 barre con larghezze deterministiche derivate dallo stesso hash (decorazione, dichiarato).
- `TOTAL` in Space Grotesk 700 grande, con timbro rosso; sopra l'intestazione `B U R N R E C E I P T` in mono 700. Il numero eroe a gradiente fuori carta, sopra: **"Your agent clocked N hours"** (stat 1).
- Footer fuori carta, in basso: `burnreceipt` a sinistra e `npx burnreceipt` a destra (meccanismo di distribuzione gratuito più affidabile; il nome del repo è sempre sull'immagine).
- Con `--demo` la riga CASHIER diventa `DEMO DATA` e un timbro diagonale "DEMO" è presente: nessun dato finto spacciabile per reale.
- Vuoti: una riga con valore 0 non si stampa (tranne Sessions/Active time); `~` segna le APPROXIMATE.

### 8.4 `receipt-compact.png`

Intestazione, PERIOD/CASHIER, 6 righe (Active time, Sessions, Prompts, Output tokens, Tool calls, Subagent calls), contatore più divertente (quello col valore più alto tra `continue`/`absolutelyRight`), TOTAL, barcode, footer. Stesso `receiptLines(w, { compact: true })`.

### 8.5 `activity.png`

Sfondo scuro del PoC. Titolo "Your month, by the hour". Eroe: `longestStreak` ("N-day streak"). Card vetro 1: **heatmap** a griglia 7 colonne (lun-dom) x righe di settimane che coprono il periodo, celle arrotondate, intensità = `dayMs` in 4 livelli del gradiente viola->ciano, giorni fuori periodo vuoti. Card vetro 2: istogramma 24 barre `hourMs` con l'ora di picco evidenziata e la didascalia "Busiest: Thu 22:00, N sessions after midnight". Footer come §8.3.

## 9. CLI

```
npx burnreceipt [options]
```

| Flag | Default | Descrizione |
|---|---|---|
| (nessuna) | ultimi 30 giorni | Scansiona, stampa il riepilogo, scrive le immagini in `--out`, stampa i percorsi |
| `--days <n>` | 30 | Ultimi n giorni |
| `--month <YYYY-MM>` | | Mese solare (fuso locale) |
| `--all` | | Tutto il disponibile (avvisa della retention) |
| `--json` | | Stampa il `Wrapped` su stdout (JSON, già anonimizzato come l'immagine); niente render; log su stderr |
| `--demo` | | Dati sintetici con seed fisso (`--seed <n>`): nessun transcript letto; per screenshot/GIF/CI |
| `--dry-run` | | Elenca file che leggerebbe + campi estratti + cosa compare sull'immagine; **non apre nessun file** (solo `stat`) |
| `--list-files` | | Elenca i percorsi `.jsonl` che verranno letti (con dimensione), poi esce |
| `--out <dir>` | `./burnreceipt/` | Cartella output (creata); non si scrive altrove |
| `--include-names` | off | Opt-in: nomi progetto (top) e nomi server MCP in terminale/JSON/immagine |
| `--plan <usd>` | | Costo mensile del tuo abbonamento -> riga "value / plan" |
| `--prices <file>` | | Tabella prezzi che sostituisce quella di default |
| `--idle <min>` | 5 | Soglia di inattività per l'active time |
| `--tz <iana>` | sistema | Fuso orario per ore/giorni/streak |
| `--claude-dir <path>` | `$CLAUDE_CONFIG_DIR` o `~/.claude` | Radice dei dati di Claude Code (`os.homedir()`, `path.join`; su Windows `%USERPROFILE%\.claude`) |
| `--no-color` | auto | Disattiva i colori (rispetta anche `NO_COLOR` e stdout non-TTY) |
| `--open` | off | Apre `receipt.png` con l'app di sistema (`xdg-open`/`open`/`start`) |
| `-h/--help`, `-v/--version` | | |

Codici di uscita: 0 ok; 1 errore utente (flag non valido, nessun dato, vedi §12); 2 errore interno. Gli avvisi vanno su stderr, i dati su stdout.

**Riepilogo terminale (default):** box a larghezza fissa 60 colonne con periodo, active time, sessioni, token (4 tipi separati), costo API-equivalente, top tool con barre `▁▃▅▇`, mini-istogramma per ora, persona, i path scritti (link OSC 8 `file://`), avvisi (retention, righe saltate). Pensato per essere utile anche senza guardare l'immagine. Lazy `import()` di satori/resvg solo se si renderizza, così `--json`/`--help`/`--dry-run` partono in ~50 ms.

## 10. Privacy e fiducia

| Letto | Mai letto |
|---|---|
| `<claudeDir>/projects/**/*.jsonl` (inclusi `subagents/`), solo con mtime nel periodo | `.credentials*`, token OAuth, qualsiasi file di auth |
| Per riga: `type`, `timestamp`, `sessionId`, `message.id/model/usage`, nomi dei `tool_use` ed estensione/conteggio righe dei loro input, `is_error`, flag di filtro (`isSidechain`, `isMeta`...) | Contenuto di Bash, output dei tool, contenuto dei `tool_result`, blocchi `thinking`, `cwd`, `gitBranch`, nomi di file/path (solo hash + estensione) |
| Testo dei **prompt umani** e delle risposte assistant: **in memoria, solo per i contatori a vocabolario fisso e la lunghezza**, poi scartato | `history.jsonl`, `stats-cache.json`, `settings*.json`, `.env`, qualsiasi file fuori da `projects/` |

- **Cosa compare sull'immagine/JSON:** solo numeri, nomi di tool, famiglie di modello, estensioni di file, contatori. Mai testo, path, nomi progetto, nomi MCP, branch, username (salvo `--include-names` per progetti/MCP).
- Nessuna rete, nessuna telemetria, nessun controllo aggiornamenti, nessuna chiamata Anthropic; non si leggono né si usano credenziali. Non si scrive nulla fuori da `--out`.
- **Allowlist nel codice:** `discover()` ammette solo file `*.jsonl` sotto `<claudeDir>/projects`; un test controlla che un file `.credentials.json` o `history.jsonl` nella fixture non venga mai aperto.
- Avviso in README: i transcript grezzi possono contenere segreti; il tool non li stampa né li salva. `npx` esegue codice: link ai sorgenti, SECURITY.md, lockfile, provenance npm.

### 10.1 Test offline (enforcement)

1. **Statico:** un test legge `src/**` e fallisce se compaiono `node:http`, `node:https`, `node:http2`, `node:net`, `node:tls`, `node:dgram`, `node:dns`, `fetch(`, `XMLHttpRequest`, `WebSocket`; `node:child_process` ammesso solo in `src/open.ts`.
2. **Dinamico:** un test sostituisce `globalThis.fetch`, `net.Socket.prototype.connect`, `dns.lookup`, `http(s).request` con funzioni che lanciano e esegue l'intera pipeline (`--demo` + fixture JSONL) in-process, compreso render PNG. Copre anche le dipendenze bundled (satori, resvg).
3. **CI di sistema:** su Linux, `sudo env "PATH=$PATH" unshare -n node dist/cli.mjs --demo --out /tmp/o` (namespace di rete vuoto) deve riuscire e produrre le 3 PNG.
4. README: sezione "Verify it yourself" con `unshare -n` / `strace -f -e trace=network` / Little Snitch.

## 11. Test

- **Unit (vitest) sulle funzioni pure**, con fixture sintetiche, nessun transcript reale (mai in repo né in `test/`): `aggregate`, `active-time` (gap, righe fuori ordine, soglia), `persona`, `prices`, `receiptLines`, filtro prompt umano, contatori, streak/fuso orario (`tz: 'UTC'` + un caso `Pacific/Auckland`).
- **Generatore di fixture JSONL** `test/helpers/fixture.ts`: costruisce righe con lo schema reale (assistant con `message.id` ripetuto e `output_tokens` crescente su più righe, `tool_use` paralleli, `<synthetic>` con errore, sidechain, `isMeta`, `tool_result` con `is_error`, `system`, riga con U+2028 raw nel testo, ultima riga troncata, riga JSON non valida, file vuoto, campi mancanti, `Task` vs `Agent`). Testi dei prompt sintetici scelti per esercitare i contatori. Test di proprietà: dedup = max output; token totali = valore noto a mano.
- **Adapter:** `read()` su fixture -> eventi attesi (e check che nessun evento contenga stringhe lunghe: nessun testo grezzo esce).
- **Smoke render (senza confronto pixel):** render delle 3 card da `--demo`, assert su firma PNG, dimensioni 1080x1920 / 1080x1350, byte > soglia, SVG ben formato, `report.html` contiene le tre SVG; stesso test col fallback wasm forzato. Niente golden pixel/hash (antialiasing diverso tra OS).
- **Offline:** §10.1.
- **CI:** matrice ubuntu / macos-14 (arm) / windows x Node 20, 22, 24: `npm ci && npm run lint && npm test && npm run build && node dist/cli.mjs --demo`; un job Alpine (musl) per il binding resvg; il job `unshare -n`.

## 12. Errori e casi limite

| Caso | Comportamento |
|---|---|
| Cartella `projects/` assente o nessun `.jsonl` | Exit 1, messaggio chiaro con il percorso cercato, `--claude-dir`/`CLAUDE_CONFIG_DIR` e nota "Claude Code only for now"; suggerisce `--demo` |
| Periodo vuoto (file esistono, 0 eventi nel periodo) | Exit 1, "No activity between X and Y", mostra l'intervallo disponibile (primo evento) e suggerisce `--all` |
| Retention | Se `--all` o `--days` richiedono più di quanto esista, o il primo evento è < ~30 giorni fa: avviso "Claude Code deletes transcripts after `cleanupPeriodDays` (default 30)"; consiglia di alzarlo in `~/.claude/settings.json` **senza modificarlo** |
| Riga JSON corrotta / ultima riga troncata (file attivo) | Saltata, conteggiata in `source.skippedLines`; avviso solo se > 1% |
| File enorme / riga enorme | Mai `readFileSync`; chunk da 1 MiB, split Buffer su 0x0A; una riga > 64 MiB viene scartata e contata; progress su stderr se TTY; si saltano i file con mtime < `sinceMs`. Budget ~3 s/GB |
| File che cresce durante la scansione | Si legge fino alla dimensione vista da `stat` all'apertura |
| Permessi negati / file sparito durante la scansione | Salta il file, avviso, continua |
| Modello sconosciuto / nuovo | Token in `unpricedTokens`, famiglia `other`; mai crash |
| Campi di schema nuovi o mancanti | Ignorati/opzionali; versione di Claude Code non letta come requisito |
| Windows | `path`/`node:url` ovunque, nessuna shell, nessun symlink; la cartella progetto è un nome codificato (non si decodifica mai: lossy); `--open` usa `start` via `cmd /c` |
| Fuso orario/DST | `Intl.DateTimeFormat` con `timeZone`; i giorni sono chiavi `YYYY-MM-DD` locali |
| Binding nativo resvg assente (`--omit=optional`, proxy) | Fallback automatico a wasm con una riga di avviso; se anche quello fallisce, si scrivono comunque SVG + HTML + terminale e exit 0 con avviso |
| `--out` non scrivibile | Exit 1, messaggio chiaro, niente scrittura parziale |
| Flag incompatibili (`--days` + `--month`, ecc.) | Exit 1 con spiegazione |
| Stesso `message.id` in file diversi (resume/fork) | Dedup globale per `message.id` (Map su tutti i file) come rete di sicurezza; il set è piccolo (~20k voci / 600 MB) |
| Sessione ripresa per giorni | Longest = active time gap-based, quindi non gonfiata |

## 13. Distribuzione

- `package.json`: `"name": "burnreceipt"`, `"type": "module"`, `"bin": { "burnreceipt": "dist/cli.mjs" }`, `"files": ["dist", "fonts", "LICENSE", "README.md"]`, `"engines": { "node": ">=20" }`, `"license": "MIT"`, `optionalDependencies` gestite da `@resvg/resvg-js`; keywords `claude-code, ai-agent, usage, receipt, offline`.
- Release: tag `v*` -> GitHub Actions con `id-token: write`, `npm publish --provenance --access public`, **trusted publishing OIDC** (pubblicare a mano una 0.0.1 prima per creare il pacchetto; npm >= 11.5.1 nel job). 2FA sull'account npm. Licenze dei font in `fonts/`.
- **README (ordine):** 1) nome + one-liner + badge (npm, license, "no network", CI); 2) **immagine hero** (`receipt-compact.png` da `--demo`, versionata in `docs/assets/`) + GIF terminale di 8 s da `--demo`; 3) `npx burnreceipt` (richiede Node 20+; link a nodejs.org, nota che l'installer nativo di Claude Code non porta Node); 4) "What you get" (4 punti); 5) **Privacy** (tabella letto/mai letto, "verify it yourself"); 6) galleria (3 card); 7) opzioni; 8) come sono calcolati i numeri (active time, token, costo: tutte le definizioni di §7); 9) agenti supportati e roadmap (Gemini CLI = v2); 10) contributing, licenza, disclaimer "Not affiliated with Anthropic, OpenAI or Spotify".
- GitHub: topics (`claude-code`, `cli`, `privacy`, `offline`, `typescript`), social preview = `receipt-compact.png`, SECURITY.md, issue template minimo.
- Prompt di sicurezza: nessun logo/colore Claude o Spotify.

## 14. Piano di lancio breve

Calendario (data odierna 2026-10-11 domenica; 10 giorni lavorativi lun 12 -> ven 23 ott; scadenza Stardance 31 ott):

1. **Ven 23 ott:** release 0.1.0 su npm. Soft launch: Hack Club Slack / Stardance, amici, compagni di classe, 10-20 sviluppatori che postano il proprio scontrino su X (il footer porta il nome).
2. **Mar 27 ott, ~14:00 UTC (mattina US Eastern): Show HN**, titolo "Show HN: Burnreceipt - your Claude Code month as a receipt, fully offline". Autore presente per le prime 3 ore.
3. **Mer 28 ott:** r/ClaudeAI (leggere regole, karma >= 50 per showcase, usare il megathread se serve), **gio 29 ott:** r/ClaudeCode, r/commandline, r/SideProject. Post con **l'immagine** e i numeri, dichiarando di essere l'autore; non incollare lo stesso testo ovunque lo stesso giorno.
4. Liste "awesome-claude-code", dev.to (post tecnico: "how I parse 600 MB of transcripts and don't use the network").

**Primo commento HN (numero sorprendente, stile CodeBurn):** un numero vero dal proprio mese, p.es. "My October: 70 h active, 11.7M output tokens, and Claude told me 'you're absolutely right' 41 times. API-equivalent value: $1,552 on a $200 plan. It all runs offline: `unshare -n npx burnreceipt` works." + il diff con ccusage (non tracking, ma scontrino + zero-network verificabile) + il dettaglio del bug U+2028 / dedup dei duplicati (credibilità tecnica).

**Aspettative oneste:** nessuna trazione 3-15 stelle; **caso centrale 25-60 in 3 settimane**; front page HN 150-500+. 100 richiede front page HN o che gli scontrini si diffondano su X. Ci restano solo 4 giorni (27-31 ott) dopo l'HN: si compensa con il soft launch del 23 ott. Nota: il picco "Wrapped" di dicembre è dopo la scadenza; il formato è pensato per un uso mensile durevole (non stagionale).

## 15. Rischi

| Rischio | Mitigazione |
|---|---|
| Formato transcript non documentato, cambia | Parser tollerante, tutti i campi opzionali, fixture multi-versione, avviso se `skippedLines` alto |
| Prezzi vecchi / modelli nuovi | Snapshot datato in vista, `--prices`, `unpricedTokens` esplicito, mai chiamare il costo "bill" |
| Conteggi errati (duplicati di streaming) | Dedup per `message.id` max-output con test; documentare |
| Persone interpretano il costo come spesa reale (abbonamento) | Etichetta "API-equivalent estimate" sulla card + `--plan` per il rapporto |
| Privacy: card che rivela dati | Default anonimo, `--dry-run`, vocabolario fisso, nessun testo/path; `--include-names` esplicito |
| Nome/marchio (Anthropic, Spotify, Merge) | Nessun "Claude/Wrapped/Anthropic" nel nome; disclaimer; niente loghi/colori altrui |
| Nicchia satura / pochi iscritti | Differenziazione su offline verificabile + formato scontrino + utilità; aspettative 25-60 |
| Binding nativo non disponibile | Fallback wasm; CI su 3 OS + musl |
| Utenti senza Node | README chiaro; binario standalone = v2 |
| Scadenza stretta (20 giorni) | Milestone sotto; tagliare card `activity` o `--prices` prima del cuore (parser + receipt) |
| Riscrittura a mano più difficile del previsto | §5.1; pochi file; niente astrazioni; `docs/REWRITE-GUIDE.md` dopo M4 |

## 16. Milestone (~10 giorni lavorativi)

| M | Giorni | Contenuto | Uscita verificabile |
|---|---|---|---|
| **M1** Parser + aggregate | 1-3 (12-14 ott) | `jsonl.ts`, adapter Claude Code (discover/read, dedup, filtri, contatori), `active-time`, `aggregate`, `prices`, `persona`, fixture generator, test unitari | `npm test` verde; `--json` su fixture; check manuale del totale su un mese reale vs `/stats` |
| **M2** Render | 4-6 (15-19 ott) | font, `h.ts`, `receiptLines` + `receiptCard`, `activity`, `png.ts` (+ fallback wasm), `html.ts`, `demo.ts` | tre PNG da `--demo` guardate a occhio, smoke test render |
| **M3** CLI + terminale | 7-8 (20-21 ott) | `cli.ts` con tutti i flag, `term.ts`, `output.ts`, `--dry-run`/`--list-files`, errori §12, `open.ts`, test offline | `npx` locale da tarball (`npm pack`) funziona; `unshare -n` ok |
| **M4** Rifinitura + README + asset | 9 (22 ott) | polish grafico, README, hero + GIF da `--demo`, SECURITY.md, CI su 3 OS + Alpine, `docs/REWRITE-GUIDE.md` (bozza) | CI verde, README completo |
| **M5** Release | 10 (23 ott) | nome ricontrollato, 0.0.1 -> trusted publishing -> 0.1.0, tag, release notes, soft launch | `npx burnreceipt` da cache fredda sul pacchetto pubblicato |

Buffer: i 4 giorni 24-27 ott (weekend + lunedì) per correzioni prima dell'HN.

## 17. Dissent

1. **Receipt invece di slide** (§8.1): l'indicazione era "signature visual format"; ho deciso per lo scontrino anziché la sequenza di slide. Se si preferisce un percorso a slide, `receiptLines` si sostituisce con N componenti: costo ~2 giorni in più, e si perde il vantaggio di riconoscibilità.
2. **Active time globale (union)**, non somma per sessione (la ricerca ha misurato 70.6 h con la somma per sessione a T=5 min): il numero in cima sarà un po' più basso con sessioni parallele, ma è più difensabile ("ore in cui eri con l'agente", non "ore-agente").
3. **Niente anteprima inline nel terminale** (iTerm2/Kitty) e nessun binario standalone in v1: tagliati per tenere il codice riscrivibile a mano.
4. **100 stelle non è un obiettivo realistico** nel solo 27-31 ott; il piano punta a 25.

## 18. Domande aperte

1. **Valori della tabella prezzi** (famiglie e tariffe cache 5m/1h dei modelli recenti, `fable`, moltiplicatore fast-mode): vanno verificati da fonte ufficiale in M1. *Raccomandazione:* snapshot datato + `--prices`; i modelli ignoti restano "unpriced" invece di indovinare.
2. **Lanciare a ottobre o aspettare dicembre?** Il Virality Bonus scade il 31/10, quindi *raccomandazione:* lancio ora (HN 27/10) con formato "mese"; un secondo giro a dicembre con un tema "year recap" per chi ha alzato `cleanupPeriodDays` (richiederebbe `stats-cache.json`, rimandato).
3. **`--plan` / confronto con l'abbonamento:** è il numero più condivisibile ("7.8x") ma l'utente deve inserirlo. *Raccomandazione:* flag opzionale, nessun prompt interattivo; l'esempio sta nel README e nel primo commento HN.
4. **Fallback wasm: dipendenza normale (+2.5 MB nel pacchetto) o opzionale?** *Raccomandazione:* incluso nel tarball (un solo `npx`, funziona sempre); rivalutare se qualcuno si lamenta della dimensione.
5. **Binario standalone per chi non ha Node** (Node SEA / `bun build --compile`): *raccomandazione:* v2, non misurato; nel frattempo README esplicito.
6. **Persona: soglie** (25%, 40%, 4 h...) sono scelte a occhio. *Raccomandazione:* tenerle, tarare in M4 sui propri transcript e su 3-4 amici, senza promettere precisione.
