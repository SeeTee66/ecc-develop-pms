# RESMART PMS — Stato corrente verificato

**Verifica:** 8 dicembre 2026, 13:20 UTC (unit, integrazione, typecheck, lint, build, prova UI) — 8 dicembre 2026, 13:45 UTC (E2E Playwright sul primo caso con `scripts/e2e.sh`)
**Checkout canonico:** `/opt/data/ecc-develop-pms` — branch `main`, HEAD `721b678` (nessun commit nuovo: le modifiche sono nel working tree, non ancora committate)
**Specifiche:** `docs/specifica-resmart-pms.md` v1.0; registro decisioni in `docs/decisions.md`; governance in `docs/development-governance.md`
**Stack approvato (DEC-02):** TypeScript, pnpm, NestJS, Drizzle ORM, PostgreSQL 16, Next.js App Router, Tailwind CSS, Docker

> Lo stato del codice si riferisce solo al checkout canonico. Il vecchio checkout sotto `/opt/data/profiles/ecc-develop/cache/scratch/ecc-develop-pms` (HEAD `157e45d`) è divergente e non è una fonte valida per il codice corrente.

## Stato tranche

| Tranche | Stato |
|---|---|
| **T0 — Fondazioni** | ~98%: backend T0 completo, `apps/web` con camere/prenotazioni/soggiorni/chiusura, QA gate verificati, E2E automatici attivi; restano le decisioni bloccanti sui provider |
| **T1 — Core operativo** | Non iniziata |
| **T2 — Distribuzione e CRM** | Non iniziata |
| **T3 — Operations e intelligence** | Non iniziata |
| **T4 — Automazione e AI avanzata** | Non iniziata |

## Implementazione osservata nel checkout canonico

### Backend NestJS (`apps/api/src`) — 12 moduli, ~35 file .ts

| Modulo | Responsabilità |
|---|---|
| **tenant** | Creazione tenant, bootstrap admin, JWT bootstrap token |
| **auth** | Login (`POST /auth/login`), JWT auth guard globale, RBAC per permesso |
| **session** | `GET /me` (utente + tenant + data aziendale) |
| **db** | Schema Drizzle, pool admin/app, `TenantDb` con GUC `resmart.tenant_id` per richiesta |
| **audit** | Audit log append-only (sola lettura via API) |
| **events** | Outbox transazionale |
| **room** | CRUD camere + due assi di stato (pulizia, tecnico) con transizioni validate dal dominio |
| **stay** | Soggiorni da prenotazione confermata, stati awaiting/in_house/finished |
| **reservation** | Prenotazioni, stati, conflitti (exclusion constraint su date) |
| **availability** | Disponibilità per intervallo, sellable/reason |
| **close** | Chiusura business-date riprendibile (checkpoint per step, pointer difeso) |

### Database
- `schema.ts`: `tenants`, `users`, `rooms`, `stays`, `reservations`, `audit_log`, `outbox`, `business_date_closes`, `business_date_room_nights` — RLS fail-closed su tutte le tabelle tenant-scoped
- 4 migrazioni SQL: `0001_init.sql`, `0002_rbac_events.sql`, `0003_global_user_email.sql`, `0004_close.sql`
- **Nuovo:** `drizzle/meta/_journal.json` — journal nel formato drizzle-kit, richiesto dal migratore ufficiale (prima assente: QA-25 non era eseguibile)

### Frontend Next.js (`apps/web`) — nuovo, scaffoldato in questo incremento
- Next.js **16.5.1** App Router, React 19.3.1, Tailwind CSS 4.3.5
- Route: `/` login (server action, JWT in cookie httpOnly), `/rooms` (lista, creazione, aggiornamento pulizia), `/reservations` (lista, creazione, cambio stato, verifica disponibilità), `/stays` (apertura soggiorno da prenotazione confermata, check-in, check-out), `/close` (stato, ultima chiusura, esecuzione)
- `lib/api.ts`: fetch server-side verso l'API con token dal cookie; nessuna logica di business duplicata
- Config: `next.config.ts`, `tsconfig.json` (bundler/JSX), `postcss.config.mjs`
- **E2E Playwright** (`apps/web/e2e`, `playwright.config.ts`): 5 spec sul flusso front-office T0 (login, camera + pulizia, disponibilità, prenotazione → conferma, soggiorno → check-in/out, chiusura giornata)

### Packages
- `packages/domain`: business date, business-close, money, reservation, room, stay, errors
- `packages/contracts`: schemi zod + tipi DTO (`MeDto`, `RoomDto`, `ReservationDto`, `StayDto`, `CloseRunDto`, `AuditEntryDto`)
- `packages/config`: ESLint + tsconfig base
- `packages/testkit`: utility per test

### Test suite (11 file .spec.ts di integrazione + 1 unit)

| File | Tipo | Copre |
|---|---|---|
| `integration/tenant.spec.ts` | Integrazione | CRUD tenant, validazione, auth |
| `integration/rooms.spec.ts` | Integrazione | CRUD camere, transizioni di stato |
| `integration/stays.spec.ts` | Integrazione | Check-in/out, stati soggiorno |
| `integration/reservations.spec.ts` | Integrazione | Prenotazioni, conflitti |
| `integration/availability.spec.ts` | Integrazione | Disponibilità |
| `integration/close.spec.ts` | Integrazione | Chiusura giornaliera (QA-10) |
| `integration/audit.spec.ts` | Integrazione | Audit append-only (API + DB) |
| `integration/migrations.spec.ts` | Integrazione | **QA-25** round-trip + upgrade con migratore ufficiale |
| `integration/concurrency.spec.ts` | Integrazione | **QA-01** ultima unità venduta una sola volta |
| `integration/tenancy.spec.ts` | Integrazione | **QA-14** matrice completa isolamento cross-tenant |
| `integration/di-probe.spec.ts` | Integrazione | Dependency injection |
| `room/room.service.spec.ts` | Unitario | Logica servizio room |

## Verifiche eseguite (8 dicembre 2026)

Comandi eseguiti nel checkout canonico, senza indebolire test, lint o configurazioni:

| Verifica | Comando | Esito |
|---|---|---|
| Unit domain | `pnpm test:unit` (`packages/domain`) | **PASS** — 6 file / 60 test |
| Unit API | `pnpm test:unit` (`apps/api`) | **PASS** — 1 file / 1 test |
| Integrazione API | `pnpm exec vitest run --config vitest.integration.config.ts` | **PASS** — 11 file / 52 test (PostgreSQL embedded, dati sintetici) |
| Typecheck | `pnpm typecheck` (tutti i workspace) | **PASS** |
| Lint | `pnpm lint` | **PASS** (resta un warning Node `MODULE_TYPELESS_PACKAGE_JSON` sul root `package.json`) |
| Build | `pnpm build` (api `tsc` + web `next build`) | **PASS** — 5 route web compilate |
| UI reale | API su PostgreSQL embedded + `next start`; prova browser su `/rooms`, `/reservations`, `/close`, `/stays` | **PASS** — vedi sotto |
| **E2E Playwright** | `pnpm test:e2e` (`scripts/e2e.sh`: Postgres embedded :55432 → API :4400 → web :3200 → Playwright) | **PASS** — 5 spec / 5 test, stack reale, dati sintetici |

### Dettaglio gate T0

- **QA-01 (concorrenza ultima unità): VERIFICATO** — 6 POST concorrenti sulla stessa camera/date: 1×201, 5×409 `ROOM_UNAVAILABLE`; verifica SQL come superuser: esattamente 1 riga per l'intervallo.
- **QA-10 (chiusura riprendibile): VERIFICATO** — happy path, ri-close 409 idempotente, data non corrente 409, ripresa post-crash senza doppie notti, close concorrenti con pointer avanzato una sola volta.
- **QA-14 (isolamento cross-tenant): VERIFICATO** — liste, accessi by-id (404 senza leak), availability, audit, close; a livello DB: GUC assente ⇒ 0 righe, INSERT/UPDATE cross-tenant rifiutati da RLS.
- **QA-25 (migrazioni round-trip/upgrade): VERIFICATO** — migratore ufficiale drizzle su DB vuoto (9 tabelle attese, 4 righe journal, constraint `reservations_no_overlap`), seconda esecuzione idempotente, DB fermo a 0003 che riceve **solo** 0004.
- **Audit append-only: VERIFICATO** — nessuna superficie di mutazione (`PUT/PATCH/DELETE/POST /audit` ⇒ 4xx), righe identiche prima/dopo i tentativi, storico che sopravvive all'annullamento dell'entità.
- **UI base: VERIFICATO** — login page 200; `/` con cookie di sessione ⇒ 307 a `/rooms`; `/rooms`, `/reservations`, `/close`, `/stays` ⇒ 200 con dati reali dell'API; prova manuale (creazione camera, prenotazione confermata, pulizia, apertura soggiorno con check-in/out, chiusura) ora coperta da **5 E2E automatici** (`apps/web/e2e/front-office.spec.ts`) che girano sullo stack completo con tenant sintetico creato per ogni test. **NON verificato**: accessibilità, responsive, browser diversi da Chromium.

### Difetti trovati e corretti in questo incremento

1. **`start:dev` non funzionante** — `tsx` non emette `emitDecoratorMetadata`: i costruttori Nest ricevevano dipendenze `undefined` (`AuthGuard.canActivate` crashava su `/me`). Corretto: `start:dev` compila con `tsc` e avvia `dist/main.js`; aggiunti `start` e `build:watch`. **Limite:** nessun hot reload.
2. **`NEXT_PUBLIC_API_URL` errata** in `.env.example` (`:3001/api/v1` su un API senza prefisso che ascolta su `:4000`): sostituita con `API_URL=http://localhost:4000`.
3. **`migrations.spec.ts` non compilava e importava moduli inesistenti**: riscritto come test reale QA-25.
4. **Pannello chiusura fuorviante**: dopo il close il pointer avanza e `GET /close` è vuoto; la pagina ora mostra data aziendale corrente e ultima chiusura registrata.
5. **Form pulizia con transizioni non valide** (`dirty → clean` rifiutata dal dominio, errore silenzioso): le opzioni derivano dalla macchina a stati e gli errori dell'API sono mostrati.
6. **`debug-migrator.ts`** (script di debug non funzionante, non tracciato): rimosso.
7. **Login sempre fallito dalla UI** — l'action confrontava `status === 200`, ma `POST /auth/login` risponde **201** (default Nest): il token arrivava e veniva scartato come errore. La prova manuale precedente non copriva il form di login; l'E2E l'ha scoperto al primo giro. Ora accetta qualsiasi 2xx.
8. **Cookie di sessione `Secure` sotto `next start`** — con `NODE_ENV=production` e http il browser scartava il cookie e ogni login si perdeva. Ora il flag dipende da `x-forwarded-proto`/`SESSION_COOKIE_SECURE`.

## Gap residui

### Critici T0
1. **Decisioni bloccanti non confermate** — PSP, channel manager, comms, fiscale, AI restano default proposti (vedi `docs/decisions.md`).

### Moderati
2. **Nessun Git remote / nessun push** — repository locale; commit e push richiedono autorizzazione esplicita. La CI è definita ma non ha mai girato su GitHub.
3. **Nessun `.env` reale** — solo `.env.example`.
4. **Nessun rate limiting** sugli endpoint pubblici (login/bootstrap).
5. **Nessun caching/Redis**, non previsto per T0.
6. **ESLint senza plugin Next** — `apps/web` è lintata con le regole TS generiche, non con `eslint-config-next`.
7. **E2E solo Chromium** — Playwright copre un solo browser; Firefox/WebKit non configurati.

### Minori
8. **Password sintetiche nei test** (`supersecret1`, `test-password`) — accettabili per ambienti embedded isolati, da non riusare in staging.

## Decisioni e contesto ECC

Il registro `docs/decisions.md` è la fonte corrente. **DEC-01, DEC-02, DEC-04, DEC-05, DEC-07, DEC-13** e **ARCH-01/02** sono approvate. DEC-03a/b/c, DEC-06 e DEC-07b sono default proposti da confermare prima dei relativi adapter; l'approvazione di DEC-07 non equivale a validazione GDPR/normativa.

La login accetta email e password, senza tenant selector; lo schema applica email admin normalizzate e globalmente univoche. Se il prodotto dovrà consentire la stessa email in più tenant, va decisa e implementata una strategia login/tenant prima del rilascio.

### Infrastruttura ECC (dettaglio)
- **Versione**: 2.2.3 (commit `4adeee67`), target `/opt/data/profiles/ecc-develop/.hermes`
- **Moduli installati**: `rules-core`, `skill-nestjs-patterns`, `skill-postgres-patterns`, `skill-docker-patterns`, `skills/deployment-patterns` (e altri core)
- **Modello**: `qwen3.6-35b-a3b-mlx` via LM Studio locale (`192.168.1.250:1234`), nessun fallback configurato
- **Skill profilo custom**: ~51 skill; `nestjs-patterns`, `postgres-patterns`, `docker-patterns` presenti solo nel core ECC

La governance specifica PMS è definita in `.hermes.md` e `docs/development-governance.md`; la skill di profilo `resmart-pms` rinvia a queste fonti. Nessun hook globale né modifica a `config.yaml` in questo incremento.

## Prossimi passi verificabili

1. **Primo run CI su GitHub** — `.github/workflows/ci.yml` copre typecheck → lint → unit → integration → build → E2E, ma non è mai stato eseguito su un runner: richiede remote e push.
2. **T1 — Core operativo**: tariffe/stagionalità (FR-06) e planning (FR-04) come primo vertical slice sopra le fondamenta T0.
3. **Commit e push** delle modifiche correnti (richiede autorizzazione esplicita: `.hermes.md` vieta commit/push senza consenso).
4. **Rate limiting** su `/auth/login` e bootstrap tenant.
5. **E2E multi-browser** (Firefox/WebKit) quando la UI stabilizza le superfici.
6. **Skill backend nel profilo** (`nestjs-patterns`, `postgres-patterns`, `docker-patterns`) se si vuole indipendenza dal core ECC.

Aggiornare questo documento solo dopo aver verificato il checkout canonico e aver eseguito i controlli citati. Usare **PASS / FAIL / NON ESEGUITO** senza estendere il risultato oltre la copertura effettiva.
