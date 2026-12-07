# RESMART PMS — Stato corrente verificato

**Verifica:** 6 dicembre 2026, 14:55 UTC — ri-verificata 6 dicembre 2026, 16:43 UTC — ri-verificata 7 dicembre 2026, 04:30 UTC (stesso checkout, tutti i controlli ripetuti con identico esito)  
**Checkout canonico:** `/opt/data/ecc-develop-pms` — branch `main`, HEAD `65a787d` (`feat(api): ...`); storico: `179dae9`→`2b540a2` (docs + scaffolding workspace, commit root), `11ebc41` (packages), `65a787d` (apps/api)  
**Specifiche:** `docs/specifica-resmart-pms.md` v1.0; registro decisioni in `docs/decisions.md`  
**Stack approvato (DEC-02):** TypeScript, pnpm, NestJS, Drizzle ORM, PostgreSQL 16, Next.js App Router, Tailwind CSS, Docker

> Lo stato del codice si riferisce solo al checkout canonico. Il vecchio checkout sotto `/opt/data/profiles/ecc-develop/cache/scratch/ecc-develop-pms` (HEAD `157e45d`) è divergente e non è una fonte valida per il codice corrente.

## Stato tranche

| Tranche | Stato |
|---|---|
| **T0 — Fondazioni** | In corso; gate non superato |
| **T1 — Core operativo** | Non iniziata |
| **T2 — Distribuzione e CRM** | Non iniziata |
| **T3 — Operations e intelligence** | Non iniziata |
| **T4 — Automazione e AI avanzata** | Non iniziata |

Nessun flusso commerciale è pronto all'uso. `apps/web` non è presente; shell UI e gate funzionali UI restano da realizzare/verificare. La chiusura business-date (QA-10) è ora implementata e verificata in integrazione.

## Implementazione osservata nel checkout canonico

- `apps/api/src` contiene moduli per tenant, auth/RBAC, session, DB/schema, audit, outbox/events, disponibilità, camere, soggiorni, prenotazioni e **chiusura business-date** (`close`: stato, checkpoint di ripresa post-crash, advancement pointer difeso, evento su outbox).
- `apps/api/drizzle/` contiene `0001_init.sql`, `0002_rbac_events.sql`, `0003_global_user_email.sql` e `0004_close.sql`.
- `packages/domain` include business date, **business-close**, money, reservation, room, stay ed errors; esistono anche `packages/contracts`, `packages/config` e `packages/testkit`.
- Il bootstrap tenant ora è transazionale e l'email admin è normalizzata/univoca globalmente (coerente con login senza tenant selector); il filtro API traduce gli errori dominio e Zod nei codici/status previsti. Pool DB chiusi allo shutdown.
- Sono presenti test unitari del dominio/API e test d'integrazione API (7 file, inclusa `close.spec.ts`); suite unit e integration verificate con PostgreSQL embedded (dettagli sotto).
- Il codice applicativo e i package sono ora **tracciati** in Git (committi `11ebc41` packages, `65a787d` apps/api su `main`); nessun remote è configurato (`git remote -v` vuoto) e non è stato fatto push.

## Verifiche eseguite

- Unit domain (`packages/domain`): **PASS**, 6 file / 60 test (incl. business-close).
- Unit API: **PASS**, 1 file / 1 test.
- `pnpm test:integration` (apps/api): **PASS**, 7 file / 35 test con PostgreSQL embedded sintetico.
- `pnpm typecheck`, `pnpm lint`: **PASS**; ESLint stampa ancora un warning Node relativo al package type.
- QA-14: **parzialmente verificato** dal test d'integrazione che nega l'accesso a una camera di un altro tenant (404); la matrice QA completa non è ancora eseguita.
- QA-10 (chiusura giornaliera): **VERIFICATO** — `close.spec.ts` dimostra happy path (200, pointer avanzato, 1 evento), ri-close idempotente (409, nessun effetto collaterale), close su data non corrente (409), **ripresa dopo crash senza duplicati** e close concorrente (nessuna duplicazione: pointer una sola volta, un solo evento, nessun double post).
- QA-01 e QA-25: **NON VERIFICATI**; i test correnti non dimostrano concorrenza sull'ultima unità né roundtrip migrazione.

La T0 resta incompleta: `apps/web` non esiste e i gate QA mancanti (QA-01, QA-25, audit append-only) richiedono implementazione/evidenza prima della promozione.

## Decisioni e contesto ECC

Il registro `docs/decisions.md` è la fonte corrente per lo stato delle decisioni. **DEC-01, DEC-02, DEC-04, DEC-05, DEC-07 e DEC-13**, oltre ad **ARCH-01/02**, sono registrate come approvate. DEC-03a/b/c, DEC-06 e DEC-07b sono default proposti da confermare prima dei relativi adapter; le altre decisioni sono rimandate secondo il registro. L'approvazione di DEC-07 non equivale a completare la validazione GDPR o normativa prima del rilascio.

La login attuale accetta solo email e password, senza tenant selector; per questo lo schema ora applica email admin normalizzate e globalmente univoche, coerenti con il test di bootstrap esistente. Se il prodotto dovrà consentire la stessa email in più tenant, va decisa e implementata una strategia login/tenant prima del rilascio.

ECC è installato nel profilo Hermes attivo `ecc-develop` (receipt `hermes-home`, target `/opt/data/profiles/ecc-develop/.hermes`, versione 2.2.3). Hermes ha elencato 61 skill locali abilitate. La governance specifica PMS è definita in `.hermes.md` e `docs/development-governance.md`; la skill di profilo `resmart-pms` rinvia a queste fonti. Non sono stati aggiunti hook globali né modificato `config.yaml`.

## Prossimi passi verificabili

1. Implementare la shell `apps/web` prevista per T0.
2. Aggiungere una prova di concorrenza sull'ultima unità (QA-01) e completare la matrice di isolamento cross-tenant di QA-14.
3. Aggiungere prova roundtrip/upgrade migrazione su DB sintetico (QA-25); migrazioni attuali sono state applicate solo nei test embedded.
4. Verificare audit append-only e completare il gate T0 prima di avviare T1.
5. Configurare/verificare un remote prima di qualsiasi push autorizzato (il codice è ora tracciato localmente).

Aggiornare questo documento solo dopo aver verificato il checkout canonico e aver eseguito i controlli citati. Usare **PASS / FAIL / NON ESEGUITO** senza estendere il risultato oltre la copertura effettiva.
