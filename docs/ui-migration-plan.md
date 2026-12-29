# Migrazione UI — Tailwind CSS v4 + shadcn/ui

Stato tracciato del refactoring dell'interfaccia di `apps/web`. Documento di progetto
(canonico): il Memory Vault ECC non è installato in questo profilo (`ecc-universal` assente),
quindi lo stato vive qui e non in un secondo posto che potrebbe divergere.

## Obiettivo e perimetro

- Stack: Next.js 16.5.1 App Router, React 19.3.1, Tailwind CSS v4, shadcn/ui (preset `radix-nova`).
- Perimetro: 38 file `.tsx` in `apps/web/app`, 32 route (29 applicative, 3 pubbliche).
- Fuori perimetro: contratti API, migrazioni DB, logica di dominio, testi (restano in italiano).
- Requisiti: UX-01, UX-05, UX-06, UX-07, NFR-04, NFR-14; contratti E2E esistenti (41 test).

## Decisioni

| ID | Decisione | Motivo |
|---|---|---|
| D-UI-01 | Tailwind v4 è già lo stack attivo (`tailwindcss@4.3.5`, `@tailwindcss/postcss`): si rifinisce, non si migra da v3 | verifica su `apps/web/package.json` e `postcss.config.mjs` |
| D-UI-02 | Token shadcn in `app/globals.css` (`@theme inline`, `:root`/`.dark`) con palette `stone` in oklch | mantiene l'identità visiva (#f6f5f2 / stone-900) senza classifiche hardcoded |
| D-UI-03 | Dark mode con cookie `resmart_theme` letto nel root layout (`<html class="dark">`), **senza `next-themes`** | lo script inline di `next-themes` sarebbe bloccato dalla CSP con nonce (X.7) |
| D-UI-04 | Nessuna DataTable con TanStack Table: `Table` shadcn + paginazione/filtri API; si rivaluta solo se una vista lo richiede | le liste sono server-rendered, evitare due implementazioni |
| D-UI-05 | Niente AI Elements: l'AI è un riassunto testuale in sola lettura in `/messages`, nessun prompt input o chat | `UX-08` descrive fonti e proposte, non un assistente conversazionale |
| D-UI-06 | `cn` dal pacchetto `cn` (nuovo default shadcn) tramite `lib/utils.ts` | già generato da `shadcn init` |
| D-UI-07 | Toast solo per azioni client; errori dei form server restano `p[role="alert"]`; skeleton decorativi senza `role="status"` | contratto E2E: 4 assert su `p[role="alert"]`, 14 su `getByRole('status')` |

## Convenzioni

1. Componenti shadcn in `components/ui/*` (generati via `pnpm dlx shadcn@latest add <nome>`, non riscritti a mano salvo deviazioni motivate come `sonner.tsx`).
2. Componenti applicativi in `components/*` (es. `theme-toggle.tsx`), pagine restano in `app/**/page.tsx`.
3. Le classi usano i token (`bg-card`, `text-muted-foreground`, `border-border`), mai `stone-*`/`white`/`red-*` hardcoded nelle viste migrate.
4. Semantica intatta: `getByLabelText`/`getByRole('button'|'row'|'link'|'status'|'heading')` e `p[role="alert"]` sono contratto di test — nessuna rinomina di label o testo.
5. Testi UI in italiano; identificatori e commenti in inglese.
6. Form: `<Label htmlFor>` + `id` esplicito (niente wrapping senza associazione).
7. Ogni onda chiude con i gate seguenti e un commit isolato.

## Gate per onda

| Gate | Comando | Atteso |
|---|---|---|
| Typecheck | `pnpm typecheck` | PASS |
| Lint | `pnpm lint` | PASS (resta il warning Node sul root `package.json`) |
| Build | `pnpm build` | PASS |
| E2E | `PLAYWRIGHT_BROWSERS_PATH=/opt/data/profiles/ecc-develop/cache/playwright pnpm test:e2e` | 41/41 PASS a inizio e fine onda |
| Browser check | stack demo (`scripts/e2e.sh` o `resmart-pms/scripts/demo-stack.sh`) + ispezione schermata | nessuna regressione visiva su vista toccata |

## Onde

- [x] **W0 — Setup e design tokens** (2026-12-18): `shadcn init` (preset `radix-nova`, base color neutral), `components.json`, `lib/utils.ts`, 15 primitivi (`button`, `card`, `input`, `label`, `select`, `badge`, `alert`, `table`, `skeleton`, `separator`, `dialog`, `sheet`, `dropdown-menu`, `tooltip`, `sonner`), token stone/oklch in `globals.css` (light+dark), `lib/theme.ts` + `lib/theme-cookie.ts`, root layout con `Toaster` + `TooltipProvider` + classe tema, `components/theme-toggle.tsx`, `app/(app)/loading.tsx`, `app/(app)/error.tsx`, `app/not-found.tsx`. Rimossi `next-themes` (dipendenza di `sonner.tsx` riscritto) e il font `Geist` di `next/font/google`. Gate: typecheck PASS, lint PASS, build PASS, E2E 41/41 PASS.
- [x] **W1 — Shell e navigazione** (2026-12-18): `app/(app)/layout.tsx` riscritto con `SidebarProvider` + `AppSidebar` (`components/app-sidebar.tsx`, client, gruppi Front office / Pricing / Ricavi e ospiti / Sistema, icona lucide per voce, stato attivo da `usePathname`, tooltip in modalità icona, `Sheet` su mobile), header con `SidebarTrigger`, nome struttura, data aziendale, `ThemeToggle` e logout nel footer; filtro permessi inalterato lato server (UX-01); contenuto in `max-w-6xl`. **Sweep token su tutte le viste** (36 file su 41): `bg-white`→`bg-card`, `border-stone-*`→`border-border`/`border-input`, `text-stone-*`→`text-foreground`/`text-muted-foreground`, bottoni primari `bg-stone-900`→`bg-primary`, stati `red/emerald/amber/sky`→`destructive/success/warning/info` con nuovi token (light+dark); nessuna classe palettes hardcoded residua. Verifica visiva su stack demo (login via cookie, `/rooms` e `/reservations` in light e dark): tema scuro leggibile, sidebar e header coerenti. Gate: typecheck PASS, lint PASS, build PASS, E2E 41/41 PASS.
- [x] **W2 — Core front desk** (2026-12-18): `/rooms`, `/reservations`, `/reservations/[id]`, `/stays`, `/housekeeping`, `/cashiering` su primitivi shadcn/ui.
- [x] **W3 — Pricing** (2026-12-18): `/rates`, `/restrictions`, `/calendar`, `/revenue`, `/close` su primitivi shadcn/ui.
- [x] **W4 — Operations** (2026-12-18): `/planning`, `/analytics`, `/operations`, `/groups`, `/guests`, `/messages`, `/upsells` su primitivi shadcn/ui.
- [x] **W5 — Admin e integrazioni** (2026-12-18): `/users`, `/security`, `/integrations`, `/organization`, `/emails`, `/ical`, `/google`, `/migration`, `/onboarding` su primitivi shadcn/ui.
- [x] **W6 — Pubbliche** (2026-12-18): `/` (login), `/book/[slug]`, `/stay/[token]`, `/invite/[token]` su primitivi shadcn/ui.
- [x] **W7 — Chiusura** (2026-12-18): `docs/project-status.md`, `docs/user-guide.md`, convenzioni UI in `resmart-pms`.
- [x] **W8 — Vista residua `/automation`** (2026-12-18): `/automation` non era elencata nelle onde W2–W5 (svista del piano) ed era rimasta l'unica vista fuori dai primitivi: convertita con `PageHeader`, `FormAlert`, `Card`, `Label`+`Input`, `select` nativi, `Table` con `data-testid` invariati, `Badge` per stato regola ed esito esecuzione, `Button`. Gate: typecheck PASS, lint PASS, build PASS, E2E 41/41 PASS.

## Registro

### 2026-12-29 — T4.7 (testo descrittivo di `/automation`)

- Una riga di descrizione in `PageHeader` su `/automation`: spiega che il worker elabora da solo eventi in attesa e date relative a ogni giro (60 s) e che «Elabora eventi» forza subito il giro degli eventi. Nessun controllo nuovo, nessuna palette hardcoded, testi e selettori E2E invariati (il pulsante «Elabora eventi» resta).
- Gate: typecheck PASS, lint PASS, build PASS (33 route), E2E 42/42 PASS (primo giro fermato da un timeout di 60 s in cashiering, verde alla ripetizione senza altro carico).

### 2026-12-28 — T4.5 (`/automation`, estensione del form)

- Nuovi controlli del form «Nuova regola» (select `triggerKind`, select `anchor`, input numerico `offsetDays`) tutti su primitivi esistenti (`Label`, `Input`, `nativeSelectClass`); colonna tabella rinominata «Trigger» con etichetta leggibile; i selettori usati dagli E2E (`getByLabel("Evento")`, `select[name=taskType]`, «Crea regola») restano invariati. Nessuna nuova palette hardcoded, nessun nuovo elemento nativo fuori dalle convenzioni.
- Gate: typecheck PASS, lint PASS, build PASS (33 route), E2E 42/42 PASS.

### 2026-12-26 — T3.20 nuova vista `/users/[id]/sessions`

- Vista aggiunta fuori dalle onde W0–W8 per chiudere il residuo funzionale FR-25-02 (revoca della singola sessione dalla UI): nasce già sui primitivi `PageHeader`, `FormAlert`, `Card`, `Table`, `Badge`, `Button` (+ `Link` in `Button asChild`), nessuna classe palette hardcoded, stato in pagina con `data-testid` (`sessions-summary`, `session-row`, `session-status`, `session-revoked`).
- Copertura: 29 viste applicative + 4 file pubblici = 33 route, tutte con `components/ui/*`; nessun `<table>`/bottoni nativi residui fuori dai primitivi.
- Gate: typecheck PASS, lint PASS, build PASS (33 route), unit 15/152 + 2/6 PASS, integrazione 53/270 PASS, E2E 41/41 PASS.

### 2026-12-18 — W8 (`/automation`, residuo del piano)

- Il conteggio di verifica post-session ha mostrato 28 viste applicative su 29 con i primitivi: `/automation` non compariva in nessuna onda. Aggiunta come W8 e convertita; ora **tutte** le 29 viste applicative e i 4 file pubblici importano `components/ui/*`.
- Residui nativi legittimi: `<input type="hidden">` (campi dei server action), checkbox native (`integrations`, `restrictions`, `calendar`, `users`), `<select>` nativi dove gli E2E usano `selectOption`.
- Gate: typecheck PASS, lint PASS, build PASS, E2E 41/41 PASS; integrazione 53/267 PASS e unit 15/152 + 2/6 PASS riverificati da Hermes sullo SHA `452736b` prima della W8.

### 2026-12-18 — W7 (Chiusura)

- `docs/project-status.md`: aggiunta la riga sul frontend shadcn/ui e tema scuro; riga nella tabella "Verifiche eseguite" per i gate UI W2–W6 (typecheck, lint, build, E2E 41/41 per onda; unit e integrazione non rieseguite in quella sessione).
- `docs/user-guide.md`: nuova sezione "Interfaccia, tema e navigazione" (sidebar per ruolo, tema chiaro/scuro da cookie, messaggi role=alert, sidebar a scomparsa su finestre strette).
- `resmart-pms` (skill, profilo ecc-develop): `references/web-ui-refactor.md` aggiornata con lo stato W0–W6 e le insidie emerse (wrapper `section`/`article` richiesti dagli E2E, props su `Card`/`Table`, id per riga, `nativeTextareaClass`, checkbox native).
- Gate: nessuna modifica di codice applicativo in W7; typecheck/lint/build/E2E restano quelli verdi di W6 (41/41).


### 2026-12-18 — W6 (Pubbliche: /, /book/[slug], /stay/[token], /invite/[token])

- `/` (login) + `app/login-form.tsx` (client): `Card` con heading `h1` preservato, `Label htmlFor` + `Input` per Email/Password/Codice MFA, `Button`, `FormAlert` per gli errori; testid `mfa-code` invariato.
- `/book/[slug]`: `Card` per il filtro date e per ogni camera, `Article` mantenuto come involucro della camera (il selettore E2E `article` con il nome camera), `Label htmlFor` + `Input` per Nome/Email ospite, `Button`, `FormAlert`; `role="status"` per la conferma.
- `/stay/[token]`: `Card` arrivo e richieste, `Label htmlFor` + `Input`/`select` nativo (`nativeSelectClass`)/`textarea` (`nativeTextareaClass`), `Button`, `FormAlert`; testi e `role="status"` invariati.
- `/invite/[token]`: `Card`, `Label htmlFor` per Password, `Button`, `FormAlert`.
- Gate: typecheck PASS, lint PASS (solo warning Node sul root `package.json`), build PASS, E2E 41/41 PASS.


### 2026-12-18 — W5 (Admin e integrazioni: /users, /security, /integrations, /organization, /emails, /ical, /google, /migration, /onboarding)

- `/security` + `mfa-panel.tsx` (client): `PageHeader`, `Card` sessione, pannello MFA in `Card` con `Label htmlFor`, `Input`, `Button`; `p[role="alert"]` via `FormAlert`, `role="status"` per la conferma; testid `mfa-secret`, `mfa-setup-code`, `recovery-codes` invariati.
- `/integrations`: `PageHeader` (titolo heading Integrazioni preservato), `FormAlert`, `Card` connettori/chiavi API/webhook/registro consegne, `Table` per le consegne, checkbox native con label cliccabile; `connectors`, `connector-*`, `new-api-key`, `new-webhook-secret`, `#api-keys` invariati.
- `/users`: `PageHeader`, `FormAlert`, `Card` nuovo utente + invito (`user-form`, `invite-form`), `Table` utenti e inviti (`user-row`, `user-status`, `invite-row`, `invite-link`); `Label htmlFor` su Nome/Email/Ruolo/Password.
- `/organization`: `PageHeader`, `FormAlert`, `Card` crea organizzazione e consenso, `Card` per organizzazione con `Table` KPI; `role="status"` e testid `consent-code` preservati.
- `/emails`, `/ical`, `/google`, `/onboarding`: `PageHeader`, `Card`, `Table`; nelle form client (`ical-forms.tsx`, `google-forms.tsx`) `Card`/`Label`/`Input`/`Button` e `FormAlert` al posto delle classi native, testid `ical-export-path`, `google-prices-path`, `google-metadata-path` invariati.
- `/migration`: `PageHeader`, `FormAlert`, `Card` nuova analisi con `textarea` nativa (`nativeTextareaClass` in `lib/ui.ts`), analisi in `Card` con `Label htmlFor` per note/riesportazione; testid `migration-*` invariati.
- Nessuna modifica a contratti API, migrazioni o logica di dominio; nessun selettore o testo E2E modificato.
- Gate: typecheck PASS, lint PASS (solo warning Node sul root `package.json`), build PASS, E2E 41/41 PASS.


### 2026-12-18 — W4 (Operations: /planning, /analytics, /operations, /groups, /guests, /messages, /upsells)

- `/planning`: `PageHeader`, `FormAlert`, `Card` per filtro, griglia camere x date con `Table` (celle con token `CELL_CLASS`, prima colonna sticky), distribuzione ARI, blocco inventario, elenco blocchi; mantenuto `p[role="status"]` per l esito del push e `placeholder="manutenzione"` sul campo motivo (selettore E2E).
- `/analytics`: `PageHeader` (sostituito `<header>` nativo), `FormAlert`, quattro `Card` KPI (`occupancy`, `adr`, `revpar`, `revenue`), `Card` pace/pickup, `Card` dettaglio giornaliero con `Table`; testid invariati.
- `/operations`: `PageHeader`, `Card` filtro, `Card` housekeeping, forecast e segmenti con `Table`; `operations-*` testid invariati.
- `/groups`: `PageHeader`, `FormAlert`, `Card` nuovo contratto (select multiplo nativo `roomIds` con `nativeSelectClass`), contratti in `Card` con `group-block`/`group-room-nights`/`group-pickup-nights` invariati, `Button variant="destructive"` per il rilascio residuo.
- `/guests`: `PageHeader`, `FormAlert`, `Card` ricerca, nuovo ospite e registro (`Table`); `Label htmlFor` su Nome/Cognome/Email.
- `/messages`: `PageHeader`, `FormAlert`, conversazioni in `ul > li > Card`, `Label htmlFor` con id per conversazione su Oggetto/Testo, `role="status"` per invio e bozza AI, `ai-draft` invariato.
- `/upsells`: `PageHeader`, `FormAlert`, `Card` nuova offerta, catalogo con `Table` (`upsell-offer`, `upsell-offer-price`), `Card` vendita con select nativi `stayId`/`offerId`; `upsell-sold` invariato.
- Nessuna modifica a contratti API, migrazioni o logica di dominio; nessun selettore o testo E2E modificato.
- Gate: typecheck PASS, lint PASS (solo warning Node sul root `package.json`), build PASS, E2E 41/41 PASS.


### 2026-12-18 — W3 (Pricing: /rates, /restrictions, /calendar, /revenue, /close)

- `/rates`: `PageHeader`, `FormAlert`, `Card` per nuovo piano, piano derivato, preventivo (involucro `<section>` perche un E2E seleziona `section` con il testo del preventivo), supplementi/sconti; `Label htmlFor` + `Input`/`select` nativo (`nativeSelectClass`), `Table` per preventivo, regole e piani; `quote-adjustments`/`quote-total`/`adjustment-row`/`flat-plan-form`/`derived-plan-form` invariati.
- `/restrictions`: `PageHeader`, `FormAlert`, `Card` per filtro date e form restrizione (`restriction-form`), `Table` con `restriction-row`; checkbox native mantenute con label cliccabile.
- `/calendar`: `PageHeader`, `FormAlert`, `batch-applied`, `Card` per anteprima prezzi e batch restrizioni, `Table` per anteprima notti, anteprima restrizioni e prezzi espliciti (`preview-price-row`, `preview-restriction-row`, `calendar-rate-row` invariati), `Input`+`Label` per `Motivo`.
- `/revenue`: `PageHeader` (sostituito l `<header>` nativo), `FormAlert`, `Card` per filtri/generazione, raccomandazioni prezzi e permanenza minima; `Table` con `revenue-row`, `revenue-delta`, `restriction-row`, `restriction-suggested` invariati.
- `/close`: `PageHeader`, `Card` per stato chiusura, `Card` con form `Esegui chiusura` (`Input` data aziendale).
- Nessuna modifica a contratti API, migrazioni o logica di dominio. Nota: il wrappers `<section>` sul preventivo di `/rates` e richiesto dal selettore E2E esistente.
- Gate: typecheck PASS, lint PASS (solo warning Node sul root `package.json`), build PASS, E2E 41/41 PASS.


### 2026-12-18 — W2 (completamento: /reservations/[id], /stays, /housekeeping, /cashiering)

- `/reservations/[id]`: `PageHeader` (ospite + riepilogo camera/date/notti) con `Badge` di stato, link indietro come `Button variant="outline" asChild`, sezione prezzo in `Card` con `Table` per le notti (data-testid `night-row`, `price-subtotal`, `adjustment-row`, `price-total` invariati), anagrafica in `Card` a griglia, errori via `FormAlert` (`p[role="alert"]`).
- `/stays`: `PageHeader`, `FormAlert`, tre `Card` (apri soggiorno, elenco soggiorni, richieste ospiti), `Label htmlFor` + `select` nativo con `nativeSelectClass`, `Input` per `reason` (`placeholder="motivo"` preservato) e `note`, `Button` per le azioni, `Table` per elenco (cella Azioni con trattino a fine flusso preservata).
- `/housekeeping`: `PageHeader`, `FormAlert`, `Card` per filtro stato, nuova attività, guasti (`Table` ticket + form segnalazione), elenco attività (`Table` con placeholder `esito`/`note` preservati).
- `/cashiering`: `PageHeader`, `FormAlert`, `Table` soggiorni/casse (form incasso/addebito e chiusura con `placeholder="motivo chiusura"`), giornale movimenti in `Card` + `Table`.
- Nessuna modifica a contratti API, migrazioni o logica di dominio; nessun selettore o testo E2E modificato.
- Gate: typecheck PASS, lint PASS (solo warning Node sul root `package.json`), build PASS, E2E 41/41 PASS.


### 2026-12-18 — W2 (parziale: pilota `/rooms`)

- `/reservations` riscritta con `PageHeader`, `FormAlert`, tre `Card` (disponibilità, nuova prenotazione, elenco), `Label`+`Input` con id espliciti, `select[name=roomId]` nativo (gli E2E usano `selectOption`), `Badge` per stato prenotazione e chip disponibilità, `Table` per l'elenco, `Button variant="outline"` per le azioni di stato. Gate: typecheck/lint/build PASS, E2E 41/41 PASS.
- `/rooms` riscritta con i primitivi: `PageHeader`, `Card`/`CardHeader`/`CardTitle`/`CardContent`, `Label`+`Input` con `id` espliciti, `Button`, `Table`/`TableHeader`/`TableBody`/`TableRow`/`TableHead`/`TableCell`, `Badge` per lo stato di pulizia.
- Nuovi helper: `components/page-header.tsx` (usa `<div>`, **non** `<header>`: `locator('header')` negli E2E è strict e con l'header di shell risolve a 2 elementi), `components/form-alert.tsx` (`p[role="alert"]` per gli errori dei form server: `Alert` di shadcn mette `role="alert"` su un div e romperebbe il selettore), `lib/ui.ts` (`nativeSelectClass` per i `<select>` nativi che i test guidano con `selectOption`).
- Gate: typecheck PASS, lint PASS, build PASS, E2E 41/41 PASS. Primo giro E2E fallito per la strict violation su `header` (v. sopra), corretto e riverificato.

### 2026-12-18 — W1

- `pnpm dlx shadcn@latest add sidebar` (`components/ui/sidebar.tsx`, `hooks/use-mobile.ts`).
- Nuovi componenti: `components/app-sidebar.tsx`; nuovo token set per gli stati: `--success`, `--warning`, `--info` (+ `-foreground`) in `globals.css` e relative utility in `@theme inline`.
- Sweep meccanico dei colori hardcoded su `apps/web/app/**/*.tsx` (36 file): vedi W1 sopra. Le viste restano con `<button>`/`<input>`/`<table>` nativi: l'estrazione nei primitivi shadcn è il contenuto delle onde W2–W6.
- Verificato a schermo con browser reale (stack demo, sessione iniettata via cookie): light `/rooms`, dark `/rooms` prima del sweep (difetto: card bianche con testo chiaro → corretto dal sweep), dark `/reservations` dopo il sweep.
- Limite dichiarato: viewport del browser di verifica molto stretto (784 px), il controllo responsive desktop resta da fare.

### 2026-12-18 — W0

- `pnpm dlx shadcn@latest init -b radix -p nova --css-variables` in `apps/web`: creati `components.json`, `lib/utils.ts`; aggiunti `class-variance-authority`, `cn`, `lucide-react`, `radix-ui`, `shadcn`, `tw-animate-css`, `sonner`.
- `pnpm dlx shadcn@latest add button card input label select badge alert table skeleton separator dialog sheet dropdown-menu tooltip sonner`.
- `sonner.tsx` riscritto: tema da prop (layout server) invece di `next-themes`; rimosso `next-themes`.
- `globals.css`: token shadcn su palette `stone` oklch, light + `.dark`, `--radius: 0.75rem`, font stack di sistema (rimosso `Geist` da `next/font/google`).
- Evidenze: `pnpm typecheck` PASS, `pnpm lint` PASS, `pnpm build` PASS (32 route + proxy), `pnpm test:e2e` 41/41 PASS; `git show --stat` del commit W0.
- Non verificato: resa visiva in dark mode con browser (primo controllo visivo con W1 sullo stack demo).
