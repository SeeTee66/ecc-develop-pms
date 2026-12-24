# RESMART PMS

PMS per hotel indipendenti e piccole strutture (DEC-01), costruito come monorepo pnpm con API NestJS + Drizzle ORM e frontend Next.js su PostgreSQL 16.

**Stato:** T0, T1, T2, T3 e T4 (T4.1, T4.2, T4.2b, T4.3) consegnati sul perimetro eseguibile senza credenziali live; trasversali X.1–X.8 consegnati tranne **X.4c**, bloccato dai dati reali di export e dall'autorizzazione alla finestra notturna del Product Owner (DEC-23). Lo stato verificato e le evidenze vivono in [`docs/project-status.md`](docs/project-status.md); il registro decisionale in [`docs/decisions.md`](docs/decisions.md).

**Limiti dichiarati:** il prodotto **non è fiscalmente conforme** (DEC-06: documenti non fiscali ed export per il commercialista), le integrazioni Stripe/SiteMinder/Resend/OpenAI restano sandbox o non eseguite finché non arrivano credenziali; il push su `origin` e la CI GitHub sono operativi (DEC-18, deploy key SSH) e nessun deploy live è stato eseguito.

## Comandi

```bash
pnpm install                                   # Node >= 20, pnpm 12
pnpm typecheck                                 # tsc --noEmit su tutti i workspace
pnpm lint                                      # ESLint
pnpm test:unit                                 # domain + unit API
pnpm test:integration                          # API su PostgreSQL embedded
PLAYWRIGHT_BROWSERS_PATH=<dir> pnpm test:e2e   # stack reale: DB + API + Next + Playwright
pnpm build                                     # build di tutti i pacchetti
```

L'E2E completo è `scripts/e2e.sh`: avvia un PostgreSQL temporaneo, applica le migrazioni `apps/api/drizzle/*.sql` in ordine, compila API e web, avvia `next start` e lancia Playwright. Dati sintetici, nessun servizio esterno.

Avvio manuale in sviluppo:

```bash
docker compose up -d db                        # PostgreSQL 16 su :5432 (poi applicare le migrazioni)
cp .env.example .env                           # poi valorizzare i segreti locali
pnpm --filter @resmart/api start:dev           # compila con tsc e avvia dist/main.js su :4000
API_URL=http://127.0.0.1:4000 pnpm --filter @resmart/web dev   # Next su :3000
```

Le migrazioni si applicano con `pnpm db:migrate` (`apps/api/scripts/db-migrate.mjs`, migratore drizzle ufficiale, `DATABASE_URL` con diritti DDL). Il comando è idempotente (`applied 0 migration(s)` alla seconda esecuzione) ed è coperto da `test/integration/migrations.spec.ts`; il bootstrap E2E (`apps/api/scripts/e2e-db.mjs`) e il restore (`pg-restore.mjs --migrations-dir apps/api/drizzle`) restano percorsi separati. Prima di un upgrade in produzione: backup verificato (X.1).

## Documentazione

| Documento | Contenuto |
|---|---|
| [`docs/specifica-resmart-pms.md`](docs/specifica-resmart-pms.md) | Specifica funzionale di riferimento (requisiti, invarianti, gate) |
| [`docs/decisions.md`](docs/decisions.md) | Registro decisioni approvate, proposte e bloccate |
| [`docs/project-status.md`](docs/project-status.md) | Stato verificato del codice, test ed evidenze |
| [`docs/user-guide.md`](docs/user-guide.md) | Manuale utente per ruolo (reception, housekeeping, cassa, direzione) |
| [`docs/configuration.md`](docs/configuration.md) | Variabili d'ambiente, provider, ruoli DB, onboarding struttura |
| [`docs/runbook-operations.md`](docs/runbook-operations.md) | Esercizio, guasti, modalità degradate, incidenti e data breach |
| [`docs/runbook-backup-restore.md`](docs/runbook-backup-restore.md) | Backup logico, restore e disaster recovery |
| [`docs/api-public.md`](docs/api-public.md) | API `/v1`, chiavi a scope, webhook firmati |
| [`docs/security-review.md`](docs/security-review.md) | Threat model, OWASP, remediation e rischi residui |
| [`docs/nfr-calibration.md`](docs/nfr-calibration.md) | Misure di carico e calibrazione NFR |
| [`docs/development-governance.md`](docs/development-governance.md) | Workflow ECC e limiti di autorizzazione |
| [`docs/repo-structure.md`](docs/repo-structure.md) | Struttura reale del monorepo |

## Struttura

```
apps/api       NestJS + Drizzle: moduli di dominio, migrazioni SQL, script operativi
apps/web       Next.js App Router: console staff e superfici pubbliche
packages/      domain (regole pure), contracts (zod/DTO), config, testkit
ops/           unità systemd per backup periodico
scripts/       orchestrazione E2E
```

Architettura: PostgreSQL unico con RLS per tenant (ARCH-01), business date di proprietà (DEC-05), hosting UE (DEC-07), VPS Linux + Docker Compose per API/DB (ARCH-02).
