# burnreceipt v0.2 — il wrapped raccontato dall'agente, in video

Data: 2026-12-07 · Stato: da approvare (rivisto dopo builder check) · Base: v0.1.0 (`b89ee85`, spec del 2026-10-11)

## 1. Intento

Oggi burnreceipt conta: legge le trascrizioni di Claude Code e stampa uno scontrino PNG del mese. I "wrapped" per agenti sono tanti e tutti contano e basta.

La v0.2 **racconta**. L'utente dice al proprio agente "fammi il wrapped" (o `/wrapped`). L'agente usa burnreceipt per i numeri esatti, legge una piccola selezione delle sessioni per capire *cosa* l'utente ha costruito, scrive la storia e ne ricava un **video verticale stile Spotify Wrapped**, che si chiude con lo scontrino che si stampa e si strappa.

Tono (deciso da Alessio): **un mix di tre registri**, cioè da flexare (festa, numeri grandi), ironico (prendersi in giro), ma **un po' serio** (cosa è stato costruito davvero, una nota onesta alla fine). Lo scopo è che la gente voglia postarlo: il video è il lancio.

Periodi: **annuale** (il wrapped principale) **e mensile**.

## 2. Obiettivi, non obiettivi, anti-obiettivi

**Obiettivi**
- Skill installabile in Claude Code che produce `wrapped-<periodo>.mp4` (1080×1920) + lo scontrino PNG, in una sola richiesta all'agente.
- Annuale da dati che esistono davvero su disco (vedi §4), con la copertura dichiarata nel video e nel JSON.
- Numeri sempre calcolati da burnreceipt, mai dall'agente. Sono esatti, tranne le **ore annuali**, che sono una stima dichiarata (§4).
- La CLI `npx burnreceipt` continua a funzionare da sola, offline, come in v0.1.

**Non obiettivi (v0.2)**
- Altri agenti (Codex, Gemini, Cursor): l'interfaccia adapter resta pronta, ma non si fa.
- Musica di sottofondo inclusa (licenze): il video è muto, con un'opzione per passare un proprio file audio.
- Server, classifiche, upload, pagina web condivisibile.
- Video orizzontale o quadrato.

**Anti-obiettivi (fallimento anche se funziona)**
- L'agente **inventa o arrotonda numeri**, oppure cita prompt privati parola per parola sul video.
- Il video sembra un template generico (slide con testo centrato su sfondo sfumato): deve essere riconoscibile come burnreceipt.
- La skill spende tanti token o minuti leggendo centinaia di MB di trascrizioni.
- Si rompe la promessa "offline" di v0.1 senza dirlo chiaramente.

## 3. Approcci considerati

1. **Skill + burnreceipt come motore** — *scelto da Alessio.* burnreceipt calcola i numeri (gratis, in locale) e prepara un estratto piccolo per la storia; l'agente scrive solo le parole; un template video fisso fa il resto. Numeri esatti, storia personale, costo basso.
2. Solo skill, l'agente legge tutto da sé: numeri inaffidabili, molto costoso (~700 MB/mese), lento. Scartato.
3. Solo `npx` con video: niente storia, uguale a tutti gli altri. Scartato.

## 4. Da dove vengono i dati

Verificato sulla macchina di Alessio il 2026-12-07:

| Fonte | Cosa contiene | Copertura tipica | Formato |
|---|---|---|---|
| `~/.claude/projects/**/*.jsonl` | trascrizioni complete (oggi lette da v0.1) | ~30 giorni (Claude Code le cancella; `cleanupPeriodDays`) | interno, non documentato |
| `~/.claude/stats-cache.json` | cache di `/stats`: `dailyActivity` (messaggi, sessioni, tool call per giorno), `dailyModelTokens` (token totali per modello per giorno), `modelUsage` (totali per modello divisi in input/output/cache), `totalSessions`, `totalMessages`, `longestSession`, `firstSessionDate`, `hourCounts` | dalla prima sessione (qui 11/08) | interno, `version: 5` |
| `~/.claude/history.jsonl` | ogni prompt digitato: `display`, `timestamp`, `project`, `sessionId` | da quando è stato installato (qui 25/04, 3489 righe) | interno |

**Regole**
- **Mensile** = trascrizioni (come v0.1) + `history.jsonl` per i prompt dei giorni già cancellati.
- **Annuale** = `stats-cache.json` + `history.jsonl` per tutto l'anno, più le trascrizioni per il dettaglio degli ultimi ~30 giorni.
- Ogni statistica nel JSON porta la sua **fonte** e il **periodo coperto**. Il video mostra una riga onesta tipo "dati dal 25 aprile" quando l'anno non è coperto tutto.
- I formati sono interni a Claude Code: ogni lettore li valida, e se un file manca o ha una `version` sconosciuta la statistica sparisce (con un avviso), senza mai far fallire il wrapped.
- **Ore annuali (deciso da Alessio: stima)**: le ore esatte (`activeMs`) esistono solo dove ci sono trascrizioni. Per il resto dell'anno si stimano da `history.jsonl`: sessioni ricostruite dagli orari dei prompt (stesso `sessionId`, buchi oltre la soglia di inattività di v0.1 non contano) più una coda fissa dopo l'ultimo prompt, calibrata sui giorni in cui ci sono sia trascrizioni sia `history.jsonl`. Nel JSON: `activeHours: { value, estimated: true, exactPart, estimatedPart }`; nel video il numero porta sempre "≈" e la dicitura "stima".
- **Persona annuale**: regole nuove basate solo su dati presenti tutto l'anno (orari dei prompt, giorni della settimana, giorni attivi, streak, numero di progetti); la persona di v0.1 resta per il mensile.
- **Costo annuale**: `dailyModelTokens` non separa input/output/cache, quindi il costo per giorno non è calcolabile esattamente. Scena 8 dell'annuale: **token dell'anno per modello** (da `dailyModelTokens`) + **$ API-equivalenti degli ultimi ~30 giorni** (dalle trascrizioni) con l'etichetta del periodo. Se tutta la storia di `modelUsage` cade nell'anno scelto, si mostra invece il costo esatto dell'anno.

## 5. I tre pezzi

### 5.1 Motore: burnreceipt (CLI)
- Nuovo `--year <YYYY>` accanto a `--month`/`--days`/`--all`.
- `--json` esteso: statistiche annuali (attività per giorno, ore del giorno, giorni attivi, streak più lunga, progetti per numero di prompt, modelli, sessione più lunga, totali), `coverage` per fonte.
- Nuovo `--highlights` (**solo testo locale, mai sull'immagine**): un estratto limitato per la storia. Per i progetti principali: nome, giorni attivi, primo e ultimo giorno, numero di prompt, e alcuni primi prompt di sessione, tagliati a ~200 caratteri. Il totale è limitato (obiettivo: < ~15 KB) perché lo legge l'agente.
- `--year` legge `stats-cache.json` e `history.jsonl` (solo timestamp, progetto e sessione per i numeri; il testo dei prompt solo con `--highlights`); `--dry-run` lo dichiara. Il testo "never reads the prompt history file" di v0.1 va aggiornato.
- **Nomi dei progetti (deciso da Alessio)**: nel video compaiono i **nomi veri**; la skill passa `--include-names` e, prima del render, mostra all'utente quali nomi finiranno nel video e chiede conferma (con la possibilità di nasconderne alcuni). La CLI da sola resta con gli alias di default.
- La privacy di default della CLI v0.1 resta: `--highlights` esiste solo se chiesto. Il README dice chiaramente: "i numeri sono calcolati offline; la storia la scrive il tuo agente, quindi l'estratto passa dal modello che usi già".

### 5.2 Skill: `wrapped`
- Plugin di Claude Code nello stesso repo: `.claude-plugin/marketplace.json` + plugin `burnreceipt` con la skill `wrapped`. Installazione: `/plugin marketplace add AlessioFerrari8/burnreceipt`, poi `/plugin install burnreceipt@burnreceipt`.
- Si attiva con "fammi il wrapped", "wrapped 2026", "wrapped di novembre", `/wrapped`. Senza periodo: annuale dell'anno in corso.
- Passi della skill:
  1. `npx -y burnreceipt@<versione> --year|--month … --json` e `--highlights`.
  2. L'agente scrive `story.json` (schema fisso, §5.3): **solo parole**. I numeri li cita per chiave (`{{stats.activeHours}}`), mai a mano.
  3. Validazione di `story.json` (script del pacchetto): schema, lunghezze massime, chiavi esistenti; se non passa, l'agente corregge e riprova.
  4. Render del video (§5.3). Se mancano Chrome o ffmpeg: si producono comunque PNG + anteprima HTML e si dice come installare ciò che manca.
  5. Risposta all'utente: percorso del video, 2-3 righe di storia, un suggerimento di didascalia da postare.
- Lingua: quella in cui l'utente parla all'agente. Il template non ha testo fisso, a parte i numeri formattati con `Intl`.

### 5.3 Video: template HyperFrames
- Progetto HyperFrames (`hyperframes`, npm, Apache-2.0) che vive **nella cartella del plugin/skill, non nel pacchetto npm `burnreceipt`**: la CLI resta leggera e offline (test statico e job `unshare -n` invariati). Il render usa `npx hyperframes@<versione fissata>`, che scarica solo al momento del video. Il template legge `stats.json` + `story.json`. Render con la CLI di HyperFrames: 1080×1920, 30 fps, MP4 H.264.
- Durata: annuale ~35-45 s, mensile ~20-25 s.
- Stile: l'identità dello scontrino di v0.1 (carta termica, JetBrains Mono / Space Grotesk, già nel pacchetto), alternata a schermate piene a colori per i numeri grandi. Ogni scena ha un registro: 🎉 flex, 😏 ironico, 🧾 serio.
- Scene (annuale; il mensile ne usa un sottoinsieme):
  1. 🎉 Apertura: "Il tuo 2026 con Claude Code".
  2. 🎉 Ore totali con conteggio che sale + un paragone (scritto dall'agente).
  3. 🎉 La mappa dell'anno (heatmap che si riempie), streak più lunga.
  4. 🧾 Il progetto dell'anno: cosa hai costruito (storia dall'estratto).
  5. 🧾 Top 3 progetti.
  6. 😏 Il giorno più folle / la sessione più lunga.
  7. 😏 Abitudini: contatori di v0.1 ("continua", "grazie", "hai perfettamente ragione") e ora preferita.
  8. 🎉 Modelli usati e costo API-equivalente (o token, vedi §4).
  9. 😏 Il titolo (persona di v0.1) come una "carta".
  10. 🧾 Nota seria finale, scritta dall'agente: una frase onesta sull'anno.
  11. 🧾 Lo scontrino che si stampa riga per riga e si strappa, con `npx burnreceipt` come firma.
- `story.json`: per ogni scena `id` (fra quelle sopra), `title` e `line`, con lunghezze massime, segnaposti `{{…}}` solo verso chiavi esistenti, e un flag per saltare una scena senza dati.

## 6. Vincoli
- Node ≥ 20, `npx`, nessun account. La CLI resta 100% offline (test CI esistente).
- Render: Chrome/Chromium + ffmpeg, richiesti solo per il video.
- La skill deve funzionare su Linux, macOS e Windows. La CI Windows oggi ha 3 test rotti (percorsi `C:\` nell'import ESM, pulizia di `--out`), **da sistemare prima di tutto**.
- Release: v0.2.0 su npm. Il primo publish lo fa Alessio a mano (`npm login`), poi si attiva il trusted publishing per `release.yml`.

## 7. Successo
- Alessio guarda il proprio wrapped 2026 e lo posterebbe.
- Il video del wrapped di Alessio è il materiale del lancio (README in alto + post).
- Un utente nuovo passa da "installo il plugin" al video in < 5 minuti, con un solo messaggio all'agente.

## 8. Lasciato a chi costruisce
- Animazioni, tempi per scena, palette dei colori pieni (dentro l'identità di v0.1).
- Il formato esatto di `--highlights` e quali sessioni sceglie, entro il limite di dimensione.
- Il nome del comando di validazione e dove vivono gli script della skill nel pacchetto.
- Le soglie per decidere quando una scena viene saltata.

## 9. Scelte fatte da Claude (da controllare)
- Video muto, con opzione per un proprio file audio (le licenze musicali bloccano una traccia inclusa).
- Testi nella lingua dell'utente, scritti dall'agente.
- Plugin nello stesso repo, non in uno separato.
- Costo annuale: token dell'anno + $ degli ultimi ~30 giorni etichettati.
- HyperFrames nella cartella del plugin, non come dipendenza npm.
- Calibrazione della stima delle ore sui giorni coperti da entrambe le fonti.
- Persona annuale con regole nuove; nomi dei progetti mostrati solo dopo conferma nella skill.
