# Struttura del repository — RESMART PMS

**Verificato:** 2026-12-12 sul checkout canonico `/opt/data/ecc-develop-pms`.
**Stack:** TypeScript, pnpm 12, NestJS 10 + Drizzle ORM, PostgreSQL 16, Next.js 16 App Router, React 19, Tailwind 4.
**Decisioni:** DEC-02 (monorepo pnpm), ARCH-01 (Postgres unico + RLS), ARCH-02 (VPS Docker Compose; web su Vercel possibile).

La versione precedente di questo documento elencava una struttura di piano (`tenant`/`properties`/`inventory` al plurale, `docker/` con Dockerfile) che **non corrisponde** al codice: è stata sostituita con l'albero reale.

## Albero

```
ecc-develop-pms/
├── pnpm-workspace.yaml            # apps/*, packages/*
├── package.json                   # script root: build, typecheck, lint, test:unit/integration/e2e
├── .env.example                   # variabili d'ambiente documentate (docs/configuration.md)
├── docker-compose.yml             # solo PostgreSQL 16 (API/web non containerizzati: gap)
├── .github/workflows/ci.yml       # typecheck, lint, unit, integration, build, E2E
├── scripts/e2e.sh                 # stack E2E: PG embedded → API → Next → Playwright
├── ops/backup/                    # systemd service + timer 6h, backup.env.example
├── apps/
│   ├── api/
│   │   ├── src/
│   │   │   ├── main.ts, app.module.ts
│   │   │   ├── common/            # errori, filtro eccezioni, security headers
│   │   │   ├── db/                # schema Drizzle, pool admin/app, withTenant/withAdmin, RLS
│   │   │   ├── auth/              # login, guard JWT, RBAC per permesso, rate limiter
│   │   │   ├── session/, tenant/, audit/, events/
│   │   │   ├── room/, stay/, reservation/, availability/, close/
│   │   │   ├── rates/, pricing/ (loader preventivo condiviso), planning/
│   │   │   ├── folio/, tasks/, maintenance/, reports/, analytics/
│   │   │   ├── public/ (booking engine), payments/, channels/, emails/
│   │   │   ├── guests/, portal/ (portale ospite + messaggi), messages/, ai/, upsells/
│   │   │   ├── groups/, revenue/, operations/ (report)
│   │   │   ├── automation/ (regole deterministiche)
│   │   │   ├── users/ (account, sessioni, inviti), organizations/ (multi-proprietà)
│   │   │   ├── restrictions/, calendar/ (batch prezzi e restrizioni)
│   │   │   ├── migration/ (migrazione legacy: dry run, riconciliazione, gate di cutover, applicazione transazionale)
│   │   │   └── integrations/ (API /v1, webhook, segreti cifrati)
│   │   ├── drizzle/               # 0001…0035 migrazioni SQL + meta/_journal.json (35 tag)
│   │   ├── scripts/               # e2e-db, pg-backup, pg-restore, bench-seed, load-test
│   │   └── test/                  # unit (vitest) + test/integration/*.spec.ts
│   └── web/
│       ├── app/
│       │   ├── page.tsx           # login
│       │   ├── book/[slug]/       # booking engine pubblico
│       │   ├── stay/[token]/      # portale ospite
│       │   ├── invite/[token]/    # accettazione invito staff (pubblica)
│       │   └── (app)/             # console staff: rooms, planning, reservations, stays,
│       │                          # guests, groups, revenue, operations, automation,
│       │                          # integrations, messages, housekeeping, cashiering, rates,
│       │                          # analytics, onboarding, migration, close, users, upsells,
│       │                          # emails, organization, restrictions, calendar
│       ├── lib/api.ts             # fetch server-side con token da cookie
│       ├── e2e/                   # Playwright: front-office, integrations, security, users, migration
│       └── playwright.config.ts
└── packages/
    ├── domain/      # regole pure: business date/close, money, reservation, room, stay, rates, payments
    ├── contracts/   # schemi zod + DTO
    ├── config/      # ESLint + tsconfig base
    └── testkit/     # utility e fixture di test
```

## Note di manutenzione

- 36 file `*.module.ts` in `apps/api/src` (moduli applicativi e di infrastruttura); `pricing` è un loader condiviso senza modulo.
- 29 route web (`page.tsx`): 25 nella console `(app)`, più login, booking pubblico, portale ospite e accettazione invito.
- Le migrazioni sono SQL scritte a mano: ogni nuovo file deve avere una voce nel journal, altrimenti il migratore non lo esegue.
- Non esistono `docker/Dockerfile.*`: API e web si avviano con Node/Next. Aggiornare questo documento se si aggiungono.
- Il vecchio checkout sotto `/opt/data/profiles/ecc-develop/cache/scratch/` è divergente e non va usato come fonte.
