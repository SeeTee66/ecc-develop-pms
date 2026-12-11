# Struttura del repository — Resmart PMS

Formalizzato il 2026-12-05.
Stack: TypeScript, NestJS + Drizzle ORM (API), Next.js + Tailwind (web), PostgreSQL, Docker.
Decisioni di riferimento: `docs/decisions.md` — DEC-02 (monorepo pnpm), ARCH-01 (Postgres + RLS), ARCH-02 (VPS Docker Compose).

## Albero del monorepo (pnpm workspace)

```
ecc-develop-pms/
├── pnpm-workspace.yaml           # apps/*, packages/*
├── package.json                  # root: script (build/test/lint/typecheck), dev tooling
├── tsconfig.base.json            # config TS condivisa (strict)
├── .env.example                  # variabili d'ambiente documentate
├── docker/
│   ├── Dockerfile.api
│   ├── Dockerfile.web
│   └── docker-compose.yml        # api + web + postgres (+ pgadmin opzionale) — target VPS
├── apps/
│   ├── api/                      # NestJS modular monolith
│   │   ├── src/
│   │   │   ├── main.ts
│   │   │   ├── app.module.ts
│   │   │   └── modules/
│   │   │       ├── tenants/          # multi-tenancy, RBAC, contesto RLS
│   │   │       ├── properties/       # FR-01 configurazione struttura e anagrafiche
│   │   │       ├── inventory/        # FR-02 (stati camere, housekeeping)
│   │   │       ├── reservations/     # FR-03 reservation management
│   │   │       ├── planning/         # FR-04 planning interattivo
│   │   │       ├── front-office/     # FR-04/FR-06 check-in/out, folio
│   │   │       ├── cashiering/       # FR-05 pagamenti, fiscalità di soggiorno
│   │   │       ├── rates/            # FR-06 rate management
│   │   │       ├── revenue/          # FR-07 RMS (Smart Revenue)
│   │   │       ├── distribution/     # FR-08 channel manager, FR-09 booking engine
│   │   │       ├── sales/            # FR-10 preventivi, gruppi, MICE
│   │   │       ├── crm/              # FR-11..13 CRM, journey, guest portal
│   │   │       ├── comms/            # FR-14 omnicanale, FR-15 upselling
│   │   │       ├── marketing/        # FR-16 reputation e automation
│   │   │       ├── operations/       # FR-17..20 housekeeping, maintenance, workflow, POS
│   │   │       ├── energy/           # FR-21 energy e smart room
│   │   │       ├── analytics/        # FR-22 BI (Smart Intelligence)
│   │   │       ├── automation/       # FR-23 smart automation engine, FR-24 RESMART AI
│   │   │       └── platform/         # FR-25 platform management e open ecosystem
│   │   ├── drizzle/                # migrazioni SQL (ogni tabella: tenant_id + RLS)
│   │   └── test/                   # integration (Postgres reale in Docker), e2e API
│   └── web/                        # Next.js App Router + Tailwind
│       ├── src/app/                # superfici: command-center, planning, front-office, rates, crm, analytics, platform
│       └── src/components/         # UI condivisa (nessuna logica di business)
├── packages/
│   ├── domain/                     # regole deterministiche pure (zero framework)
│   │   └── src/{reservations,inventory,rates,fiscal,money,business-date}/
│   ├── contracts/                  # single source of truth: schemi zod (DTO API, eventi outbox, payload provider)
│   ├── config/                     # preset eslint / prettier / tsconfig
│   └── testkit/                    # factory dati sintetici + fake provider (sandbox)
├── ops/backup/                    # systemd timer + unità di backup/verifica (X.1)
├── docs/
│   ├── specifica-resmart-pms.md     # la specifica (fonte di verità)
│   ├── decisions.md                # registro DEC/ARCH con stati
│   ├── runbook-backup-restore.md    # X.1: backup, restore, DR, drill
│   ├── security-review.md           # X.2: threat model, OWASP, remediation, rischi
│   ├── nfr-calibration.md           # X.3: carico misurato, RTO, RPO, limiti
│   └── repo-structure.md           # questo documento
└── .github/workflows/ci.yml        # typecheck → lint → unit → integration (docker postgres) → build
```

## Stato attuale (verificato 8 dicembre 2026)

L'albero sopra è la **destinazione** (moduli per famiglia FR). L'implementazione T0 attuale è più piccola e diversa nella forma:

```
apps/api/src/{tenant,auth,session,db,audit,events,room,stay,reservation,availability,close,rates,pricing,planning,folio,tasks}/
apps/api/src/app.module.ts, main.ts, common/{errors.ts,error-filter.ts}
apps/api/drizzle/0001..0010 + meta/_journal.json
apps/api/test/integration/*.spec.ts (testkit: embedded-postgres)
apps/web/app/{layout.tsx,page.tsx,actions.ts,login-form.tsx}
apps/web/app/(app)/{layout.tsx,rooms,planning,reservations,stays,housekeeping,cashiering,rates,close}
apps/web/lib/api.ts
apps/web/e2e/*.spec.ts + playwright.config.ts
scripts/e2e.sh (Postgres embedded → API → web → Playwright)
.github/workflows/ci.yml (typecheck → lint → unit → integration → build → E2E)
packages/{domain,contracts,config,testkit}
docker-compose.yml (solo PostgreSQL) — nessun docker/ con Dockerfile api/web
```

Mancano ancora rispetto a questo documento: cartelle `docker/` con Dockerfile API/Web (compose attuale ha solo il DB), cartella `apps/web/src/`.

## Convenzioni

### `packages/domain` — regole deterministiche pure
- Zero dipendenze da framework: solo TypeScript + stdlib.
- Ogni invariante `BR-xx` esiste qui come funzione pura testabile (es. `canTransition(reservation, to)`, `applyNoShow(folio, policy)`).
- Nessuna I/O: input e output immutabili; gli effetti (DB, provider) restano nei moduli API.
- Prima di toccare un modulo: verificare che le regole `BR`/`NFR` rilevanti esistano qui e siano testate.

### `packages/contracts` — single source of truth
- Schemi zod per DTO API, eventi di dominio (outbox) e payload provider.
- `apps/api` e `apps/web` importano da qui; mai tipi duplicati.

### `packages/testkit`
- Factory di dati sintetici (proprietà, camere, prenotazioni) e fake dei provider (PSP, channel manager, fiscale in sandbox).
- I test non toccano mai API reali di provider.

### `apps/api` — NestJS modular monolith
- Un modulo per famiglia FR (mappatura nell'albero sopra).
- `shared/`: audit append-only, eventi outbox (pattern transazione + outbox), money (integer minor units, mai float), business-date.
- Drizzle: migrazioni in `apps/api/drizzle`; **ogni tabella ha `tenant_id`** e policy RLS.
- Client DB tenant-scoped: a ogni request `SET app.tenant_id` (enforcement RLS, ARCH-01).

### `apps/web` — Next.js App Router + Tailwind
- Superfici: Command Center, Planning, Front Office, Rate/Revenue, CRM, Analytics, Platform.
- Solo dati da API: mai logica di business duplicata (le regole vivono in `packages/domain`).

### `docker/`
- Target VPS (ARCH-02): `docker-compose.yml` con api + web + postgres.
- Il frontend può andare su Vercel in produzione; il compose resta il riferimento di sviluppo.

## Qualità e CI
- Pipeline: typecheck → lint → unit (domain) → integration (API + Postgres reale in Docker) → build.
- E2E: Playwright contro lo stack completo; ogni scenario `QA-xx` ha uno spec e2e tracciabile.
- Definition of Done: §9.3 della specifica (invarianti, audit, permessi, stati, errori, dati sintetici).
