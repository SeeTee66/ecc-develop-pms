# RESMART PMS — Stato corrente verificato

   **Verifica:** 12 dicembre 2026, 00:58 UTC — typecheck, lint, unit domain 13 file/130 test + unit API 1/1, integrazione API 42 file/213 test, E2E 31 test (stack reale), build api+web — tutti PASS nel checkout canonico, con X.4a (migrazione legacy: dry run, riconciliazione, gate di cutover) inclusa
**Checkout canonico:** /opt/data/ecc-develop-pms — branch main, working tree pulito; origin su GitHub via deploy key SSH (DEC-18), origin/main allineato al commit locale piu recente (push verificato l 11/12/2026); esito CI GitHub non riverificato in questa sessione. Conteggio commit e hash HEAD da git log, non da questo documento.
**Specifiche:** `docs/specifica-resmart-pms.md` v1.0; API pubblica in `docs/api-public.md`; registro decisioni in `docs/decisions.md`; governance in `docs/development-governance.md`; backup/DR in `docs/runbook-backup-restore.md`; security review in `docs/security-review.md`; calibrazione NFR in `docs/nfr-calibration.md`; manuale utente in `docs/user-guide.md`, configurazione in `docs/configuration.md`, runbook di esercizio in `docs/runbook-operations.md`, migrazione legacy in `docs/legacy-migration.md`
**Stack approvato (DEC-02):** TypeScript, pnpm, NestJS, Drizzle ORM, PostgreSQL 16, Next.js App Router, Tailwind CSS, Docker

> Lo stato del codice si riferisce solo al checkout canonico. Il vecchio checkout sotto `/opt/data/profiles/ecc-develop/cache/scratch/ecc-develop-pms` (HEAD `157e45d`) è divergente e non è una fonte valida per il codice corrente.

## Stato tranche

| Tranche | Stato |
|---|---|
| **T0 — Fondazioni** | ~98%: backend T0 completo, `apps/web` con camere/prenotazioni/soggiorni/chiusura, QA gate verificati, E2E automatici attivi; restano le decisioni bloccanti sui provider |
| **T1 — Core operativo** | **Completa (T1.1–T1.6)**: tariffe, snapshot prezzo, planning con blocchi, folio/cassa con quadratura, task/housekeeping, manutenzione. **FR-06-03 restrizioni** consegnate (stop-sell, min/max stay, CTA/CTD, anticipo min/max, canale; precedenza esplicita, motivo verificabile su disponibilità e preventivo); **FR-06-06 modifica batch in calendario** consegnata (anteprima con confronto notte per notte, token anti-stale, esiti per data/tipo/canale, audit); FR-06-04 (supplementi occupazione, sconti e promozioni non fiscali) consegnata |
| **T2 — Base commercializzabile** | In corso — **T2.1 booking engine**, **T2.3 caparra 30% + webhook**, **T2.4 policy cancellazione flex7**, **T2.2 ARI push (sandbox)**, **T2.5 export commercialista**, **T2.6 KPI/analytics**, **T2.7 email transazionali (sandbox)** consegnati. T2 è **completa** sul perimetro implementabile senza credenziali live. Provider decisi il 9/12: Stripe sandbox, SiteMinder, Resend; fiscalità senza provider (export per commercialista). Restano analytics/onboarding e le integrazioni live (SiteMinder/Stripe non eseguite) |
| **T3 — Differenziazione** | In corso — **T3.1 CRM ospiti**, **T3.2 pace/pickup**, **T3.3 portale ospite**, **T3.4 inbox ospiti**, **T3.5 AI in sola lettura**, **T3.6 upselling**, **T3.7 sales e gruppi**, **T3.8 revenue assistito**, **T3.9 report operativi** consegnati; **UI upselling da reception** e **registro email** consegnati. T3 è completa sul perimetro implementabile senza dati/provider esterni |
| **T4 — Automazione e AI avanzata** | In corso — **T4.1 automation engine deterministico** consegnato (regole su eventi, azioni solo task, ledger idempotente, simulazione, kill switch). **T4.2 API pubblica + webhook firmati** consegnata (API `/v1` con chiavi a scope, paginazione e idempotenza; webhook HMAC con retry, log, replay e segreti ruotabili). **T4.2b limiti operativi** consegnata: quota per chiave API con 429/`Retry-After` e worker periodico che enqueue/ritenta le consegne in scadenza con lo stesso percorso del dispatch manuale. Resta T4.3 multi-proprietà, **bloccata in attesa delle decisioni DEC-19…DEC-22** sul modello organizzazione/proprietà e sull'autorità dei grant cross-tenant (`docs/decision-request-T4.3.md`) |
| **X — Trasversali pre go-live** | In corso — **X.1 backup/restore + procedura DR** consegnato (backup logico firmato e cifrabile, timer systemd 6h con retention, restore provato con RLS, sequence, FK e journal delle migrazioni; runbook in `docs/runbook-backup-restore.md`). **X.2 security review** consegnata (`docs/security-review.md`): guard SSRF webhook, rate limit login, anti formula-injection CSV, security headers API/web, audit dipendenze 25→7 con drizzle 0.45.4. **X.3 calibrazione NFR** consegnata (`docs/nfr-calibration.md`, evidenze in `docs/evidence/`): p95 48–50 ms su 10 worker con 0 errori, restore di 508k righe in 7,5 s. **T4.3 organizzazioni sopra le strutture** consegnata (DEC-19…22, opzione B): aggregazione solo con codice di consenso monouso della struttura, RLS invariata, ogni lettura consolidata auditata. **X.5 documentazione** consegnata: manuale utente per ruolo, configurazione, runbook operativo, README e struttura del repository allineata al codice. **X.4a migrazione legacy** consegnata: contratto di export versionato, dry run in sola lettura con riconciliazione crediti/incassi e blocco delle doppie vendite, approvazione cutover solo a zero bloccanti, UI `/migration` (`docs/legacy-migration.md`); resta X.4b (fase di applicazione) bloccata dal campione reale di export e dalla mappa codici; RPO resta una decisione PO (DEC-09) |

## Implementazione osservata nel checkout canonico

### Backend NestJS (`apps/api/src`) — 27 moduli, ~84 file .ts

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
| **rates** (T1.1) | Piani tariffari (periodo, camera o struttura, priorità, min/max, giorni settimana) e preventivo notte per notte deterministico; **FR-06-04** supplementi occupazione e sconti/promozioni non fiscali con condizioni esplicite, dettaglio riga per riga e ritiro auditato |
| **restrictions** (FR-06-03) | Restrizioni per data/camera/canale: stop-sell, min/max stay, CTA/CTD, anticipo min/max; precedenza esplicita, motivo verificabile su availability, preventivo e prenotazione; audit e isolamento tenant |
| **calendar** (FR-06-06) | Modifica batch di prezzi e restrizioni su un intervallo (max 92 giorni): anteprima in sola lettura con confronto notte per notte, esiti per data/tipo/canale, token di anteprima che rifiuta l'applicazione se il calendario è cambiato (`PREVIEW_STALE`), audit del batch; nessun canale esterno dichiarato sincronizzato |
| **pricing** (T1.2) | Loader unico del preventivo, condiviso da `/rates/quote`, disponibilità, booking engine e snapshot della prenotazione; applica le regole FR-06-04 e garantisce `total = subtotal + somma righe` |
| **planning** (T1.3) | Griglia camere × date e blocchi inventario (soft release, audit) |
| **folio** (T1.4) | Cassa per soggiorno: notti dallo snapshot, incassi/addebiti append-only, chiusura a saldo zero |
| **tasks** (T1.5) | Coda operativa (pulizia/ispezione/manutenzione) con assegnazione e chiusura; pulizia generata al check-out |
| **maintenance** (T1.6) | Ticket di guasto con priorità 1–3, ciclo open → in_progress → resolved e risoluzione obbligatoria |
| **public** (T2.1) | Booking engine anonimo: risoluzione per slug, disponibilità live, hold con preventivo congelato, prenotazione idempotente |
| **payments** (T2.3) | Caparra 30% su provider (sandbox offline / Stripe reale dietro env), webhook firmato idempotente, conferma solo a importo corrispondente |
| **channels** (T2.2) | Push ARI per camera/notte (disponibilità + prezzo) su adapter SiteMinder sandbox; log di ogni invio |
| **reports** (T2.5) | Export non fiscale: CSV movimenti con totali + PDF riepilogo di cassa |
| **analytics** (T2.6) | KPI occupazione/ADR/RevPAR dallo snapshot per notte, dettaglio giornaliero |
| **emails** (T2.7) | Email transazionali su adapter sandbox (log `email_log`) e Resend dietro env, non eseguito |
| **guests** (T3.1) | Registro ospiti con consenso come evidenza (fonte+data), anonimizzazione GDPR che conserva lo storico |
| **portal** (T3.3) | Accesso ospite per token alla propria prenotazione: orario di arrivo dichiarato e richieste pre-soggiorno gestite dalla reception |
| **messages** (T3.4) | Inbox per prenotazione: messaggi staff→ospite registrati su `email_log` e visibili nel portale |
| **ai** (T3.5) | Riassunti e bozze di risposta generati da fatti del PMS, salvati con provider/stato, fallback deterministico, nessuna azione |
| **upsells** (T3.6) | Catalogo offerte e vendita su soggiorno in casa con addebito sul folio, una volta per soggiorno |
| **groups** (T3.7) | Contratti di gruppo e allotment: blocco camere, cutoff, pickup/rooming list senza doppio consumo, rilascio residuo, audit |
| **revenue** (T3.8) | Suggerimenti prezzo deterministici e spiegati da occupazione e pickup, salvati come raccomandazioni con floor/ceiling; nessun endpoint applica la tariffa (autonomia A1) |
| **operations** (T3.9) | Report operativi in sola lettura: performance housekeeping (stati, tempo medio, assegnatari), forecast deterministico con prenotato vs stimato separati, segmenti da legami reali (diretta, booking engine, gruppo) |
| **automation** (T4.1) | Regole deterministiche su eventi outbox con azioni limitate a task operativi, ledger esecuzioni idempotente (una causa = un effetto), simulazione senza scritture, pausa/kill switch tenant |
| **integrations** (T4.2) | API pubblica `/v1` con chiavi a scope (hash SHA-256, revoca immediata), paginazione e idempotenza; console webhook con endpoint per tenant, segreto cifrato AES-256-GCM, firma HMAC-SHA256, retry con backoff, registro consegne, replay entro 30 giorni e rotazione segreto. Nessun provider esterno: il ricevitore è scelto dall'hotel |
| **migration** (X.4a) | Migrazione da PMS legacy (E2E-15): contratto di export versionato `resmart.legacy-export/1`, dry run in sola lettura che analizza riferimenti, dettaglio notturno, sovrapposizioni interne e con le vendite già in casa, riconciliazione di crediti e incassi dichiarati, gate di approvazione del cutover con nota e audit. Nessuna scrittura: la fase di applicazione (X.4b) richiede il campione reale di export |

### Sicurezza (X.2)
- `apps/api/src/integrations/webhook-target.ts` — guard SSRF per gli URL webhook (protocolli, indirizzi privati/loopback/link-local/metadata, verifica DNS, opt-in on-premise).
- `apps/api/src/auth/login-rate-limit.ts` — limiter in-memory del login per (IP, account) e per IP; 429 con `Retry-After`.
- `apps/api/src/common/security-headers.ts` — header di sicurezza API, `x-powered-by` disabilitato (usato da `main.ts` e dai test).
- `apps/web/next.config.ts` — header di sicurezza e `poweredByHeader: false` per la UI.
- `apps/api/src/reports/reports.service.ts` — neutralizzazione delle formule nei CSV esportati.
- `docs/security-review.md` — threat model, OWASP, remediation, audit dipendenze, rischi residui.
### Prestazioni e calibrazione (X.3)
- `apps/api/scripts/bench-seed.mjs` — dataset sintetico via SQL (camere, prenotazioni, soggiorni, folios, movimenti) per misure riproducibili.
- `apps/api/scripts/load-test.mjs` — sonda di carico autenticata con percentili p50/p95/p99, error rate e req/s per endpoint; non dichiara SLO.
- `apps/api/scripts/pg-create-db.mjs` — database vuoto per drill di restore (rifiuta un nome esistente).
- `docs/nfr-calibration.md` + `docs/evidence/nfr-benchmark-2026-12-11/` — misure reali e JSON grezzi (26k e 508k righe).

- **X.3 carico e RTO: MISURATO (ambiente locale, non produzione)** — dataset A 26.102 righe e B 508.204 righe (600 camere, 1.200 prenotazioni, 504.000 movimenti). 10 worker per 20 s su `/rooms`, `/reservations`, `/availability`, `/planning`, `/analytics/kpis`: 8.491 richieste (A) e 8.275 (B), **0 errori**, p95 aggregato 48,6 / 50,3 ms, ~413–424 req/s aggregati. Backup B 10,9 s (185 MB), restore completo su DB vuoto 7,5 s con 36 tabelle e conteggi verificati. **Limiti**: stesso host, PostgreSQL embedded, nessun TLS/proxy, nessun carico in scrittura, nessuna prova su `/v1`; RPO resta 6 h contro il target proposto di 15 min (decisione PO in `docs/nfr-calibration.md` §4).
### Strumenti operativi (X.1)

- `apps/api/scripts/pg-backup-lib.mjs` — primitive condivise: discovery tabelle/colonne/PK, ordine di dipendenza FK, impronta schema, manifest e SHA-256, cifratura AES-256-GCM (scrypt), retention.
- `apps/api/scripts/pg-backup.mjs` — backup logico in una snapshot, output `.jsonl` per tabella + `manifest.json`; opzioni `--out`, `--prune`, `--migrations-dir`, `BACKUP_ENCRYPTION_KEY`, `BACKUP_DIR`.
- `apps/api/scripts/pg-restore.mjs` — verifica/acquisizione (`--verify-only`, `--latest`), restore DR completo con migrazioni, impronta schema, FK, sequence e confronto conteggi.
- `ops/backup/` — unità systemd `resmart-backup.service` + timer 6h con verifica post-backup, `backup.env.example`, tabella retention.
- `docs/runbook-backup-restore.md` — procedura operativa, drill, guasti, limiti dichiarati.


### Database
- `schema.ts`: `tenants`, `users`, `rooms`, `stays`, `reservations`, `audit_log`, `outbox`, `business_date_closes`, `business_date_room_nights`, `rate_plans`, `reservation_rate_nights`, `room_date_blocks`, `folios`, `folio_movements`, `tasks`, `maintenance_tickets`, `booking_holds`, `booking_idempotency`, `payments`, `payment_events`, `channel_pushes`, `email_log`, `guests`, `guest_requests`, `ai_suggestions`, `upsell_offers`, `upsell_sales`, `group_blocks`, `pricing_suggestions`, `automation_rules`, `automation_runs`, `automation_settings`, `api_keys`, `webhook_endpoints`, `webhook_deliveries`, `api_idempotency`, `date_restrictions`, `date_rates` — RLS fail-closed su tutte le tabelle tenant-scoped
- 29 migrazioni SQL: `0001_init`, `0002_rbac_events`, `0003_global_user_email`, `0004_close`, `0005_rate_plans`, `0006_reservation_price`, `0007_planning_blocks`, `0008_folio`, `0009_tasks`, `0010_users_column_grant`, `0011_maintenance_tickets`, `0012_booking_engine`, `0013_payments`, `0014_cancellation_terms`, `0015_channel_pushes`, `0016_email_log`, `0017_guests`, `0018_guest_portal`, `0019_guest_messages`, `0020_ai_suggestions`, `0021_upselling`, `0022_group_blocks`, `0023_pricing_suggestions`, `0024_automation`, `0025_public_api_webhooks`, `0026_date_restrictions`, `0027_date_rates`, `0028_rate_adjustments`, `0029_organizations`
- `pnpm db:migrate` (`apps/api/scripts/db-migrate.mjs`): migrazioni con il migratore drizzle ufficiale, idempotente; script `db:migrate` in root e `apps/api`.
- **Nuovo:** `drizzle/meta/_journal.json` — journal nel formato drizzle-kit, richiesto dal migratore ufficiale (prima assente: QA-25 non era eseguibile)

### Frontend Next.js (`apps/web`) — nuovo, scaffoldato in questo incremento
- Next.js **16.5.1** App Router, React 19.3.1, Tailwind CSS 4.3.5
- Route: `/` login, `/book/[slug]` booking pubblico, `/integrations` (chiavi API, webhook, registro consegne), `/analytics`, `/onboarding`, `/guests`, `/messages`, `/groups`, `/revenue`, `/operations`, `/automation`, `/stay/[token]`, `/rooms`, `/planning` (griglia + blocchi), `/reservations` (lista, creazione con totale venduto, stati, disponibilità) e `/reservations/[id]` (dettaglio con snapshot prezzi notte per notte), `/stays` (apertura soggiorno, check-in/out), `/housekeeping` (coda operativa), `/cashiering` (cassa, incassi, chiusura), `/rates` (piani, preventivo con restrizioni, ritiro), `/restrictions` (calendario restrizioni per data/camera/canale), `/calendar` (modifica batch prezzi/restrizioni con anteprima), `/close`
- `lib/api.ts`: fetch server-side verso l'API con token dal cookie; nessuna logica di business duplicata
- Config: `next.config.ts`, `tsconfig.json` (bundler/JSX), `postcss.config.mjs`
- **E2E Playwright** (`apps/web/e2e`, `playwright.config.ts`): 29 test sul flusso front-office T0 + T1 + booking pubblico + KPI + ospiti + portale + messaggi + integrazioni + restrizioni + calendario batch (login, camere, prenotazioni, soggiorno + task, chiusura, tariffe, planning, cassa, chiave API e webhook, restrizioni min-stay, batch prezzo/restrizioni da UI, security headers, upselling da reception, registro email, dettaglio prenotazione con snapshot prezzi)

### Packages
- `packages/domain`: business date, business-close, money, reservation, room, stay, errors
- `packages/contracts`: schemi zod + tipi DTO (`MeDto`, `RoomDto`, `ReservationDto`, `StayDto`, `CloseRunDto`, `AuditEntryDto`)
- `packages/config`: ESLint + tsconfig base
- `packages/testkit`: utility per test

### Test suite (39 file .spec.ts di integrazione + unit domain/API)

| File | Tipo | Copre |
|---|---|---|
| `integration/tenant.spec.ts` | Integrazione | CRUD tenant, validazione, auth |
| `integration/rooms.spec.ts` | Integrazione | CRUD camere, transizioni di stato |
| `integration/stays.spec.ts` | Integrazione | Check-in/out, stati soggiorno |
| `integration/reservations.spec.ts` | Integrazione | Prenotazioni, conflitti |
| `integration/availability.spec.ts` | Integrazione | Disponibilità |
| `integration/close.spec.ts` | Integrazione | Chiusura giornaliera (QA-10) |
| `integration/audit.spec.ts` | Integrazione | Audit append-only (API + DB) |
| `integration/migrations.spec.ts` | Integrazione | **QA-25** round-trip + upgrade con migratore ufficiale; comando `pnpm db:migrate` da DB vuoto (journal completo) e seconda esecuzione idempotente (`applied 0`) |
| `integration/concurrency.spec.ts` | Integrazione | **QA-01** ultima unità venduta una sola volta |
| `integration/tenancy.spec.ts` | Integrazione | **QA-14** matrice completa isolamento cross-tenant |
| `integration/rates.spec.ts` | Integrazione | **FR-06** piani, preventivo, precedenza, conflitto, audit, isolamento |
| `integration/restrictions.spec.ts` | Integrazione | **FR-06-03** stop-sell, min/max stay, CTA, anticipo, canale, precedenza camera > struttura, 409 `STAY_RESTRICTED`, audit, isolamento, rimozione con motivo |
| `integration/reservation-price.spec.ts` | Integrazione | **T1.2** snapshot immutabile, riprezzatura vietata, grant-level immutability |
| `integration/calendar.spec.ts` | Integrazione | **FR-06-06** anteprima con confronto e totale variazione, applicazione identica all'anteprima, `PREVIEW_STALE`, percent su piano e su override, rimozione che ripristina il piano, restrizioni batch per canale con merge, limiti (92 giorni, camera nota, almeno una modifica), isolamento cross-tenant, filtro giorni, audit del batch |
| `integration/planning.spec.ts` | Integrazione | **T1.3** griglia, blocchi, BLOCK_CONFLICT/OVERLAP, ROOM_BLOCKED, finestra |
| `integration/folio.spec.ts` | Integrazione | **T1.4** quadratura dallo snapshot, incassi, FOLIO_NOT_BALANCED, append-only |
| `integration/tasks.spec.ts` | Integrazione | **T1.5** task da check-out, assegnazione, chiusura terminale, isolamento |
| `integration/booking-engine.spec.ts` | Integrazione | **T2.1** slug, hold, prezzo congelato, idempotenza, scadenza, cross-tenant |
| `integration/payments.spec.ts` | Integrazione | **T2.3** caparra 30%, webhook firmato, replay, mismatch importo, pagamento fallito |
| `integration/cancellation.spec.ts` | Integrazione | **T2.4** snapshot flex7, quota gratuita/a pagamento, cancellazione |
| `integration/channels.spec.ts` | Integrazione | **T2.2** ARI per camera/notte, hold/blocchi chiudono la notte, finestra, isolamento |
| `integration/reports.spec.ts` | Integrazione | **T2.5** CSV con totali, PDF valido e leggibile, isolamento tenant |
| `integration/analytics.spec.ts` | Integrazione | **T2.6** occupazione/ADR/RevPAR, annullamenti esclusi, isolamento |
| `integration/emails.spec.ts` | Integrazione | **T2.7** email registrata al booking, nessun doppio invio sul replay, log privato |
| `integration/guests.spec.ts` | Integrazione | **T3.1** anagrafica, email unica, consenso/revoca con audit, link da prenotazione, anonimizzazione GDPR, isolamento |
| `integration/portal.spec.ts` | Integrazione | **T3.3** token valido/malformato, orario di arrivo, richieste, risoluzione singola, soggiorno chiuso |
| `integration/messages.spec.ts` | Integrazione | **T3.4** messaggio su prenotazione, rifiuto senza email, thread nel portale, isolamento |
| `integration/ai.spec.ts` | Integrazione | **T3.5** riassunto da fatti reali, bozza, audit con provider, isolamento |
| `integration/organizations.spec.ts` | Integrazione | **T4.3** creazione organizzazione, consenso obbligatorio, consenso monouso, aggregazione solo delle strutture collegate, 403 per estranei, revoca che ferma l'aggregazione |
| `integration/upsells.spec.ts` | Integrazione | **T3.6** catalogo, vendita con addebito folio, doppia vendita rifiutata, isolamento |
| `integration/groups.spec.ts` | Integrazione | **T3.7** contratto con camere bloccate, pickup intero/parziale (split), cutoff, rooming list, rilascio residuo senza doppio conteggio, isolamento |
| `integration/revenue.spec.ts` | Integrazione | **T3.8** suggerimento su notte sold-out e su notte vuota, determinismo, refresh senza duplicati, nessuna applicazione, dismiss, isolamento |
| `integration/operations.spec.ts` | Integrazione | **T3.9** housekeeping (create/completate/tempo medio), forecast booked vs stimato, segmenti diretta/engine/gruppo con ricavi, finestra invalida, isolamento |
| `integration/automation.spec.ts` | Integrazione | **T4.1** regola da evento, duplicato nome, simulazione senza effetti, esecuzione singola con ledger, replay senza doppio task, kill switch, regola disattivata, isolamento |
| `integration/maintenance.spec.ts` | Integrazione | **T1.6** priorità, ciclo di risoluzione, guardie, isolamento |
| `integration/backup-restore.spec.ts` | Integrazione | **X.1** backup coerente in un’unica snapshot con manifest e SHA-256 per file, rilevamento di un file manomesso, cifratura AES-256-GCM con chiave obbligatoria, restore su DB vuoto con conteggi e contenuti identici, sequence di identità avanzate, FK attive, journal delle migrazioni ripristinato e RLS fail-closed/isolata per tenant |
| `e2e/security.spec.ts` | E2E | **X.2** header di sicurezza sulla UI reale (nosniff, DENY, referrer-policy, permissions-policy, nessun `x-powered-by`) |
| `e2e/organization.spec.ts` | E2E | **T4.3** codice di consenso della struttura, collegamento all'organizzazione, riga KPI consolidata, revoca |
| `e2e/upsells.spec.ts` | E2E | **T3.10** UI upselling da reception: catalogo offerta, vendita su soggiorno in casa con cassa aperta, addebito 25,00 sul folio (100,00 → 125,00), movimento `Upsell: …`, rifiuto della seconda vendita |
| `e2e/emails.spec.ts` | E2E | **T3.11** registro email in sola lettura: prenotazione pubblica ⇒ email di conferma registrata (sandbox), destinatario/oggetto/provider/stato visibili, nessuna consegna dichiarata |
| `integration/security.spec.ts` | Integrazione | **X.2** header di sicurezza API e assenza fingerprint, rate limit login (429 + Retry-After, recupero dopo reset), blocco SSRF su loopback/localhost/IPv6/metadata, classificatore indirizzi privati/pubblici |
| `integration/integrations.spec.ts` | Integrazione | **T4.2** chiavi API e scope, isolamento via chiave, paginazione, idempotenza, firma HMAC verificata su ricevitore loopback, retry con backoff, replay entro 30 giorni e per endpoint disabilitato, rotazione segreto, revoca immediata |
| `integration/api-key-rate-limit.spec.ts` | Integrazione | **T4.2b** quota per chiave: 3 chiamate consentite con `x-ratelimit-*` decrescenti, quarta ⇒ 429 `API_RATE_LIMITED` + `Retry-After`, recupero alzando il cap; 401/403 non consumano quota |
| `integration/di-probe.spec.ts` | Integrazione | Dependency injection |
| `room/room.service.spec.ts` | Unitario | Logica servizio room |
| `packages/domain/test/rates.test.ts` | Unitario | Notti, precedenza, ambiguità, clamp, determinismo (13 test) |

## Verifiche eseguite (11 dicembre 2026, 23:06 UTC)

Comandi eseguiti nel checkout canonico, senza indebolire test, lint o configurazioni:

| Verifica | Comando | Esito |
|---|---|---|
| Unit domain | `pnpm test:unit` (`packages/domain`) | **PASS** — 11 file / 106 test |
| Unit API | `pnpm test:unit` (`apps/api`) | **PASS** — 1 file / 1 test |
| Integrazione API | `pnpm exec vitest run --config vitest.integration.config.ts` | **PASS** — 41 file / 206 test (PostgreSQL embedded, dati sintetici) |
| Typecheck | `pnpm typecheck` (tutti i workspace) | **PASS** |
| Lint | `pnpm lint` | **PASS** (resta un warning Node `MODULE_TYPELESS_PACKAGE_JSON` sul root `package.json`) |
| Build | `pnpm build` (api `tsc` + web `next build`) | **PASS** — 11 route web compilate |
| UI reale | API su PostgreSQL embedded + `next start`; prova browser su `/rooms`, `/reservations`, `/close`, `/stays` | **PASS** — vedi sotto |
| **E2E Playwright** | `pnpm test:e2e` (`scripts/e2e.sh`: Postgres embedded :55432 → API :4400 → web :3200 → Playwright) | **PASS** — 28 test (login, camere, prenotazioni, soggiorno+task, chiusura, tariffe, planning, cassa, manutenzione, booking pubblico, chiave API + webhook, restrizioni min-stay, batch prezzo/restrizioni da UI, security headers, upselling da reception, registro email, dettaglio prenotazione) |

### Dettaglio gate T0

- **QA-01 (concorrenza ultima unità): VERIFICATO** — 6 POST concorrenti sulla stessa camera/date: 1×201, 5×409 `ROOM_UNAVAILABLE`; verifica SQL come superuser: esattamente 1 riga per l'intervallo.
- **QA-10 (chiusura riprendibile): VERIFICATO** — happy path, ri-close 409 idempotente, data non corrente 409, ripresa post-crash senza doppie notti, close concorrenti con pointer avanzato una sola volta.
- **QA-14 (isolamento cross-tenant): VERIFICATO** — liste, accessi by-id (404 senza leak), availability, audit, close; a livello DB: GUC assente ⇒ 0 righe, INSERT/UPDATE cross-tenant rifiutati da RLS.
- **QA-25 (migrazioni round-trip/upgrade): VERIFICATO** — migratore ufficiale drizzle su DB vuoto (10 tabelle attese, 5 righe journal, constraint `reservations_no_overlap`), seconda esecuzione idempotente, DB fermo a 0003 che riceve **solo** le migrazioni pendenti, con conteggio atteso derivato dal journal.
- **`db:migrate` (deploy tooling): VERIFICATO** — `apps/api/scripts/db-migrate.mjs`, esposto come `pnpm db:migrate` (root e `apps/api`), applica il journal con il migratore drizzle ufficiale su `DATABASE_URL` (diritti DDL). Su un database vuoto del cluster embedded: 28 migrazioni applicate (`journal 28/28`), tabelle `webhook_deliveries`/`automation_rules` presenti; seconda esecuzione `applied 0 migration(s)`; nessun effetto sul journal. Limiti: il comando non crea il ruolo applicativo né i grant del cluster (bootstrap separato) e non sostituisce un backup verificato prima di un upgrade in produzione.
- **Audit append-only: VERIFICATO** — nessuna superficie di mutazione (`PUT/PATCH/DELETE/POST /audit` ⇒ 4xx), righe identiche prima/dopo i tentativi, storico che sopravvive all'annullamento dell'entità.
- **FR-06 (tariffe, sottoinsieme P1): VERIFICATO (perimetro non fiscale)** — FR-06-01/02/05 coperti: preventivo deterministico notte per notte (test di uguaglianza su due chiamate), precedenza camera > struttura > priorità, conflitto irrisolto ⇒ 409 `RATE_PLAN_AMBIGUOUS`, clamp min/max, filtro giorni della settimana, fallback alla tariffa base, audit su creazione/ritiro, isolamento cross-tenant. **FR-06-04 (non fiscale) coperto** dalla riga dedicata sotto. **NON coperti**: imposte incluse/escluse e aliquote normative (bloccate da B.6), tariffe derivate; batch in calendario coperto dalla riga FR-06-06, restrizioni dalla riga FR-06-03.
- **FR-06-03 (restrizioni di soggiorno): VERIFICATO** — `date_restrictions` (migrazione 0026, RLS per tenant) con una riga per data + camera (null = struttura) + canale; precedenza esplicita e non silenziosa (camera+canale > camera > struttura+canale > struttura), due righe dello stesso scope rifiutate con `RESTRICTION_AMBIGUOUS`; validazione (min/max stay, anticipo, canale) ⇒ 409 `INVALID_RESTRICTION` o 422. Applicazione: `POST /reservations` ⇒ 409 `STAY_RESTRICTED` con le violazioni nel messaggio; booking engine pubblico ⇒ `STAY_RESTRICTED` su hold, motivo `restricted` in availability pubblica; availability interna e `/rates/quote` riportano `sellable`/`reason`/`violations` (STOP_SELL, MIN_STAY, MAX_STAY, CLOSED_TO_ARRIVAL, CLOSED_TO_DEPARTURE, MIN_ADVANCE, MAX_ADVANCE); audit su create/update/remove e isolamento cross-tenant verificato. **NON coperti**: restrizioni per singolo piano tariffario; imposte restano fuori (B.6).
- **FR-06-04 supplementi, sconti e promozioni (non fiscale): VERIFICATO** — tabella `rate_adjustments` (migrazione 0028, RLS per tenant) per supplementi di occupazione (persone incluse, prezzo per persona extra, cap) e sconti/promozioni (percentuale sul subtotale notti o importo fisso per notte), con finestra date, giorni della settimana, min notti e priorità espliciti; regola ritirata con motivo e audit. Il loader unico del preventivo (`loadRoomQuote`) applica le regole e restituisce `subtotal`, righe di dettaglio e `total` = subtotale + somma righe; un insieme di regole che renderebbe il totale negativo è rifiutato (`ADJUSTMENT_EXCEEDS_SUBTOTAL`). `POST /reservations` e il booking engine congelano le righe in `reservation_price_adjustments` e `GET /reservations/:id/price` le restituisce; `/rates/quote` espone il dettaglio e accetta `occupancy` (1..10). Verificato: supplemento 1 extra × 30 EUR × 3 notti = 90 EUR con totale 390 EUR = 300 + 90; promo 10% applicata solo con min 3 notti (−30 EUR su 300); snapshot prenotazione con 1 riga e totale coincidente; isolamento cross-tenant; rifiuto sconto ambiguo (422) e occupazione non valida (422); E2E su UI `/rates` con totale 576 EUR = 540 + 90 − 54. **Limiti**: nessuna imposta/aliquota (B.6), sconti calcolati sul subtotale notti e non sui supplementi, nessun codice promo/coupon nominativo.
- **FR-06-06 modifica batch in calendario: VERIFICATO** — tabella `date_rates` (migrazione 0027, RLS per tenant) come livello esplicito notte per notte: camera calendario > struttura calendario > piano camera > piano struttura > tariffa base; la rimozione riporta la notte al piano. `POST /calendar/preview` è in sola lettura e restituisce confronto notte per notte (attuale, proposto, differenza, esito), totale variazione, esiti per data/tipo/canale e un token deterministico sullo stato; `POST /calendar/apply` richiede il token e rifiuta con 409 `PREVIEW_STALE` se il calendario è cambiato. Verificato: applicazione identica all'anteprima (3 notti, +180,00 €), percent su piano (10000 → 11500) e su override (11500 → 12650), rimozione che ripristina il piano (`source: plan`), batch restrizioni per canale con merge dei campi non citati, rifiuto percent su struttura (`BATCH_SCOPE_UNSUPPORTED`), valuta non coerente (`CURRENCY_MISMATCH`), oltre 92 giorni (`BATCH_RANGE_TOO_LARGE`), camera inesistente (404), richiesta vuota (422), isolamento cross-tenant, filtro giorni con notti `skipped`, audit `calendar_batch.applied` con motivo. **Limiti**: nessun invio ARI (la risposta dichiara `externalSynced: false`); il token copre lo stato letto nella transazione di apply, non è un lock su scritture concorrenti lunghe.
- **T1.2 prezzo venduto: VERIFICATO** — lo snapshot nasce nella stessa transazione della prenotazione, non viene riscritto da un cambio tariffa successivo, sopravvive all'annullamento ed è immutabile anche a livello di grant (UPDATE/DELETE negati al ruolo applicativo).
- **T1.3 planning: VERIFICATO** — griglia coerente con prenotazioni/blocchi/stato tecnico; blocco rifiutato su notti vendute (`BLOCK_CONFLICT`) o sovrapposto (`BLOCK_OVERLAP`); notte bloccata non vendibile (`ROOM_BLOCKED`, `reason: blocked`); sblocco con motivo; finestra massima 62 giorni; isolamento cross-tenant.
- **T1.4 quadratura: VERIFICATO** — le notti a cassa sommano esattamente al prezzo venduto; incassi e addebiti append-only; chiusura rifiutata con saldo residuo (`FOLIO_NOT_BALANCED`) e dopo la chiusura (`FOLIO_CLOSED`); E2E porta la cassa a saldo zero.
- **T3.7 gruppi/allotment: VERIFICATO** — il contratto blocca le camere tramite `room_date_blocks` con `group_block_id` (stessa fonte di verità di availability/planning/prenotazioni, nessun secondo modello inventario). Il pickup intero rilascia la riga e crea una prenotazione confermata al prezzo di contratto (snapshot notte per notte); il pickup parziale divide il segmento (testa/coda mantengono il blocco); il rilascio residuo libera solo le notti non ritirate e conserva le prenotazioni. Cutoff superato ⇒ `GROUP_CUTOFF_PASSED`; ritiro fuori finestra ⇒ `GROUP_PICKUP_OUT_OF_RANGE`; camera non nel blocco ⇒ `GROUP_ROOM_NOT_IN_BLOCK`; rooming list con camera duplicata ⇒ `GROUP_ROOM_DUPLICATE`. **QA-03 coperto**: pickup + rilascio residuo lasciano inventario coerente e nessun doppio conteggio (verificato su availability prima/dopo).- **T1.5 coda operativa: VERIFICATO** — il check-out crea la pulizia nella stessa transazione; l'assegnazione porta a `in_progress`; la chiusura è terminale e auditata.
- **T3.8 revenue assistito: VERIFICATO** — generazione deterministica per camera/notte da occupazione reale (notti vendute da `reservation_rate_nights`) e pickup a 7 giorni. Regole documentate: occupazione ≥85% ⇒ +10%, ≤40% ⇒ −10%, pickup ≥ camere vendibili ⇒ +5, nessun pickup e occupazione <70% ⇒ −5; suggerimento sempre dentro la banda corrente ±15% (floor/ceiling persistiti). Rigiocare la generazione aggiorna la stessa proposta aperta (indice unico parziale), non ne duplica. Non esiste alcuna superficie che applichi la tariffa: `listRooms`/`listRates` restano invariati nel test. Dismiss tracciato con audit; isolamento cross-tenant verificato.
- **T3.10 UI upselling da reception: VERIFICATO** — pagina `/upsells` (voce di navigazione dedicata): catalogo con prezzo esplicito e stato, creazione offerta, ritiro; la vendita elenca solo i soggiorni in casa con cassa aperta e addebita una sola volta il folio (`source: upsell`). E2E `upsells.spec.ts` sul flusso reale: offerta 25,00 EUR, apertura cassa a 100,00 EUR (1 notte venduta), vendita ⇒ movimento `Upsell: Late check-out` e saldo 125,00 EUR; secondo tentativo rifiutato con messaggio esplicito. **Fuori perimetro dichiarato**: presentazione dell’offerta nel booking engine e nel portale ospite (richiede endpoint pubblici dedicati).
- **T3.11 registro email: VERIFICATO** — pagina `/emails` in sola lettura (destinatario, oggetto, tipo, provider, stato reale, anteprima del corpo, limite 50 righe); in sandbox lo stato è “Registrata (sandbox)” e non viene presentato come consegnato. Il flusso pubblico ora inoltra `guestEmail` alla prenotazione: E2E `emails.spec.ts` prenota dal booking engine e trova la riga “Prenotazione confermata” con stato registrato. **Limite**: disponibile ad admin/duty_manager (permesso `emails.read`); la navigazione non è filtrata per ruolo (gap dichiarato).
- **T3.9 report operativi: VERIFICATO** — housekeeping: attività create nella finestra per stato, completate, tempo medio di chiusura e conteggio per assegnatario (nome letto con grant di colonna, mai `select *` su users). Forecast: notti prenotate da `reservation_rate_nights` (provisional/confirmed/completed) più stima deterministica dal pickup medio a 14 giorni, limitata alla capacità; booked e projected restano campi distinti e il metodo è dichiarato nella risposta. Segmenti: diretta / booking engine (hold consumato) / gruppo (`group_block_id`), con prenotazioni, notti e ricavo; nessun campo inventato. Isolamento cross-tenant e finestra invalida (422) verificati.- **UI base: VERIFICATO** — login page 200; `/` con cookie di sessione ⇒ 307 a `/rooms`; `/rooms`, `/reservations`, `/close`, `/stays` ⇒ 200 con dati reali dell'API; prova manuale (creazione camera, prenotazione confermata, pulizia, apertura soggiorno con check-in/out, chiusura) ora coperta da **16 E2E automatici** (`apps/web/e2e/front-office.spec.ts`) che girano sullo stack completo con tenant sintetico creato per ogni test. **NON verificato**: accessibilità, responsive, browser diversi da Chromium.
- **T3.12 dettaglio prenotazione: VERIFICATO** — `GET /reservations/:id` e `GET /reservations/:id/price` alimentano `/reservations/[id]`: notti congelate con data e importo, subtotale, righe di rettifica (supplemento/sconto), totale, stato pagamento, termini di cancellazione, link al portale ospite; una prenotazione inesistente restituisce 404. E2E `reservation-detail.spec.ts` sullo stack reale: camera a 120,00 EUR/notte, 2 notti ⇒ 2 righe `night-row`, subtotale e totale 240,00 EUR; ritorno all'elenco. Limite: resa dell'istante `createdAt`/`pricedAt` in UTC, non nel fuso della proprietà.
- **T4.2 API pubblica e webhook: VERIFICATO** — `/v1/rooms`, `/v1/reservations`, `/v1/availability` rispondono solo con chiave valida e scope adeguato (401 senza chiave/malformata/revocata, 403 `API_SCOPE_DENIED`); la chiave incorpora il tenant ma i dati restano filtrati da RLS, verificato con due tenant. Paginazione `page`/`limit` con `total`/`hasMore`. `POST /v1/reservations` richiede `Idempotency-Key` (8–200 caratteri): stesso payload ⇒ stessa prenotazione e nessun doppio evento, payload diverso ⇒ 409 `IDEMPOTENCY_CONFLICT`. Webhook: endpoint per tenant, segreto mai restituito alla creazione e conservato cifrato; consegna reale su ricevitore HTTP loopback con header `x-resmart-signature: t=<unix>,v1=<HMAC-SHA256>` verificato indipendentemente; risposta 500 ⇒ stato `pending` con backoff e tentativo registrato, retry manuale ⇒ consegna al secondo tentativo; replay crea una nuova riga (`replay_of`) e conserva l'originale; replay oltre 30 giorni ⇒ `REPLAY_WINDOW_EXPIRED`; endpoint disabilitato ⇒ `ENDPOINT_DISABLED`; rotazione segreto invalida la firma precedente; revoca chiave immediata (401). **Limiti**: verifica live con un ricevitore reale non eseguita per assenza di un endpoint dell'hotel.
- **T4.2b limiti operativi/API e webhook: VERIFICATO** — quota per chiave API a finestra fissa di 60 s (default 600/min, `API_KEY_RATE_LIMIT_PER_MINUTE`): ogni risposta autorizzata porta `x-ratelimit-limit/remaining/reset`; al superamento ⇒ 429 `API_RATE_LIMITED` con `Retry-After`; 401 (chiave assente/malformata/revocata) e 403 (scope) non consumano quota. Test `api-key-rate-limit.spec.ts` (2 test). Worker `WebhookDeliveryScheduler`: ogni 60 s (`WEBHOOK_SCHEDULER_INTERVAL_MS`, minimo 5 s; `WEBHOOK_SCHEDULER=off` lo spegne) individua via admin pool i tenant con endpoint attivo o consegna in scadenza e riusa lo stesso `dispatch` della console (enqueue idempotente, backoff, log, audit; un tick senza lavoro non scrive audit). Test in `integrations.spec.ts`: consegna fallita ⇒ `pending`, finestra di backoff aperta, `runOnce()` ⇒ `delivered` al secondo tentativo con 2 richieste al ricevitore. **Limiti dichiarati**: quota in memoria e per istanza (nessuno store condiviso); nessuna quota sul bootstrap tenant; worker in-process senza lock distribuito, quindi in multi-istanza due tick potrebbero tentare la stessa consegna.
- **X.2 security review: VERIFICATA con remediation** — report in `docs/security-review.md` (threat model, OWASP, rischi residui con owner). Correzioni con test: (1) CSV formula injection neutralizzata anteponendo `'` a celle che iniziano con `= + - @ tab CR` (`reports.spec.ts`); (2) SSRF webhook: solo http(s), blocco IPv4/IPv6 loopback/RFC1918/link-local/metadata, verifica DNS, `redirect: error`, errore non ritentato, opt-in `WEBHOOK_ALLOW_PRIVATE_TARGETS` per ricevitori on-premise (`security.spec.ts`, `integrations.spec.ts`); (3) rate limit login 10/5min per account e 50/5min per IP con 429 + `Retry-After` e reset al successo (`security.spec.ts`); (4) security headers su API e web e rimozione `x-powered-by` (`security.spec.ts`, `e2e/security.spec.ts`); (5) dipendenze: override `multer 2.5.0`, `qs 6.16.1`, `body-parser 1.20.9`, `file-type 21.3.2` e `drizzle-orm 0.44.7 → 0.45.4`, `pnpm audit` da 25 a 7 vulnerabilità. **Residui aperti**: tinypool/vitest e zod/Nest richiedono major; nessun MFA, nessuna revoca JWT, rate limit in-memory per istanza, nessuna CSP, segreti in env (dettaglio in `docs/security-review.md` §5).
- **T4.1 automation engine: VERIFICATO** — regole per evento outbox con azioni solo task (nessun pagamento, messaggio o prezzo: FR-23-04/DEC-16). Ledger automation_runs con indice unico (tenant, regola, evento): il replay della stessa causa non crea un secondo task. dispatch elabora eventi pendenti o uno specifico, marca published_at solo dopo aver considerato le regole e registra per ogni run esito, versione regola, evento e task. Simulazione in sola lettura senza scritture. Kill switch tenant (paused) blocca nuove esecuzioni con 409 AUTOMATION_PAUSED; regola disattivata non produce effetti. Limite dichiarato: il drain e invocato esplicitamente da endpoint/UI, non da uno scheduler; trigger su data relativa (FR-23-03) e retry/compensazione (FR-23-08) restano gap.
- **X.1 backup/restore + DR: VERIFICATO (dati sintetici)** — `apps/api/scripts/pg-backup.mjs` esporta tutte le tabelle in un’unica transazione `REPEATABLE READ`, con righe renderizzate da PostgreSQL (`jsonb_build_object`: date e timestamp restano testo, `bigint`/`numeric` come testo per non perdere precisione), manifest con SHA-256 per file e impronta dello schema, cifratura opzionale AES-256-GCM (scrypt). `pg-restore.mjs` verifica manifest e checksum, rifiuta un target non vuoto, applica le migrazioni del repository e scrive `drizzle.__drizzle_migrations` come il migratore ufficiale, confronta l’impronta dello schema, carica le tabelle parents-first in una transazione con FK attive, ripristina le sequence e confronta i conteggi. **Evidenza** (`backup-restore.spec.ts`, 4 test): 15 tabelle popolate/23 righe, contenuti identici su 8 tabelle chiave (incluse PK composta e `folio_movements`), sequence `audit_log` che riparte oltre 42, FK ancora attive, RLS fail-closed e isolamento per tenant conservati, manomissione rilevata (`checksum mismatch`), verifica senza chiave rifiutata, secondo restore su target pieno rifiutato. **Limiti**: RPO reale = intervallo del timer (6 h default, target NFR-08 15 min non raggiunto), nessuna copia off-site, nessuna misura di RTO su volumi reali, ruoli del cluster esclusi dal backup.

### Difetti trovati e corretti in questo incremento

1. **`start:dev` non funzionante** — `tsx` non emette `emitDecoratorMetadata`: i costruttori Nest ricevevano dipendenze `undefined` (`AuthGuard.canActivate` crashava su `/me`). Corretto: `start:dev` compila con `tsc` e avvia `dist/main.js`; aggiunti `start` e `build:watch`. **Limite:** nessun hot reload.
2. **`NEXT_PUBLIC_API_URL` errata** in `.env.example` (`:3001/api/v1` su un API senza prefisso che ascolta su `:4000`): sostituita con `API_URL=http://localhost:4000`.
3. **`migrations.spec.ts` non compilava e importava moduli inesistenti**: riscritto come test reale QA-25.
4. **Pannello chiusura fuorviante**: dopo il close il pointer avanza e `GET /close` è vuoto; la pagina ora mostra data aziendale corrente e ultima chiusura registrata.
5. **Form pulizia con transizioni non valide** (`dirty → clean` rifiutata dal dominio, errore silenzioso): le opzioni derivano dalla macchina a stati e gli errori dell'API sono mostrati.
6. **`debug-migrator.ts`** (script di debug non funzionante, non tracciato): rimosso.
7. **Login sempre fallito dalla UI** — l'action confrontava `status === 200`, ma `POST /auth/login` risponde **201** (default Nest): il token arrivava e veniva scartato come errore. La prova manuale precedente non copriva il form di login; l'E2E l'ha scoperto al primo giro. Ora accetta qualsiasi 2xx.
8. **Cookie di sessione `Secure` sotto `next start`** — con `NODE_ENV=production` e http il browser scartava il cookie e ogni login si perdeva. Ora il flag dipende da `x-forwarded-proto`/`SESSION_COOKIE_SECURE`.
9. **Email di conferma mai registrata dalle prenotazioni web** — l’action pubblica passava `guestEmail` alla hold ma non alla chiamata di prenotazione; l’API invia l’email solo quando `guestEmail` è nel body della booking, quindi le prenotazioni fatte dalla UI non registravano alcun invio (i test API passavano perché lo inviavano esplicitamente). Corretto: l’action inoltra `guestEmail`; E2E `emails.spec.ts` verifica la riga "Registrata (sandbox)" nel registro.

## Gap residui

### Critici T0/T1
1. **Decisioni bloccanti non confermate** — PSP, channel manager, comms, fiscale, AI restano default proposti (vedi `docs/decisions.md`).
2. **T1 completo, T2 in attesa di decisioni** — booking engine, channel manager, fiscalità, analytics, onboarding e POS richiedono la conferma dei provider (PSP, SiteMinder, SdW) e la validazione normativa prima di scrivere adapter reali.
3. **Cassa senza adempimenti fiscali** — nessun documento fiscale, nessuna chiusura di cassa per operatore, nessun PSP: richiede DEC-03/DEC-06 e validazione normativa prima del rilascio.
4. **La prenotazione non memorizza il prezzo** — risolto: snapshot notte per notte in T1.2 ed esposto nella UI di dettaglio (T3.12, `/reservations/[id]`, E2E `reservation-detail.spec.ts`).

### Moderati
1. **Quota `/v1` in memoria e bootstrap senza limiter** — la quota per chiave API è per istanza (default 600/min); il bootstrap tenant resta senza quota. Da chiudere prima di un deployment multi-istanza/esposizione pubblica (security review §5).
2. **Nessun `.env` reale** — solo `.env.example`; nessun secret manager (NFR-02 parziale).
3. **Nessun caching/Redis**, non previsto per T0.
4. **Major vulnerabili residue** — `zod` 3, `@nestjs/core` 10 e `vitest` 3 hanno advisory con fix solo in major successive; `pnpm audit --audit-level=high` esce non-zero. Piano di upgrade con suite completa verde prima del go-live. Mancano inoltre MFA, revoca JWT e CSP (owner e condizioni in `docs/security-review.md`).
5. **ESLint senza plugin Next** — `apps/web` è lintata con le regole TS generiche, non con `eslint-config-next`.
6. **E2E solo Chromium** — Playwright copre un solo browser; Firefox/WebKit non configurati.
7. **Backup senza PITR né copia off-site** — X.1 fornisce backup logici verificati e un restore provato, ma l'RPO è l'intervallo del timer (6 h) e non esiste replica fuori host: da chiudere con l'infrastruttura reale. Le tabelle sono lette interamente in memoria in restore (accettabile per proprietà piccole).
8. **Nessun Dockerfile per API/web** — `docker-compose.yml` avvia solo PostgreSQL; mancano immagini applicative e reverse proxy TLS.
9. **Navigazione non filtrata per ruolo** — le voci di menu restano visibili a tutti i ruoli; una voce senza permesso risponde 403 (upselling e registro email hanno ora una UI dedicata).

### Minori
1. **Password sintetiche nei test** (`supersecret1`, `test-password`) — accettabili per ambienti embedded isolati, da non riusare in staging.
2. **Localizzazione solo italiana** — testi UI in italiano; non esiste ancora un dizionario EN (NFR-14 parziale).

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

1. **X.4 — Migrazione PMS legacy (E2E-15) senza downtime — BLOCCATO da un dato esterno.** Serve un campione di export del PMS legacy (formato, campi, volumi), la mappa dei codici (camere, tariffe, stati) e la policy di cutover del Product Owner. Senza il formato reale non si può scrivere un import verificabile: qualsiasi parser sarebbe inventato. Sblocco: il Product Owner fornisce l'export e nomina il referente del vecchio gestionale.
2. **X.5 — Documentazione utente e runbook operativo: CONSEGNATA** (`docs/user-guide.md`, `docs/configuration.md`, `docs/runbook-operations.md`, `README.md`, `docs/repo-structure.md`). Con X.5 e X.6 (tooling `db:migrate`) il backlog non bloccato è esaurito: i prossimi item richiedono input esterni.
3. **T4.3 Multi-proprietà / catene — BLOCCATO da una decisione del Product Owner.** Oggi `tenant` coincide con la proprietà (ARCH-01). Opzioni: (a) organizzazione sopra i tenant con membership; (b) tabella `property_grants` platform-level con approvazione del tenant destinatario; (c) rimandare T4.3. Nessuna opzione può essere scelta dall'agente.
4. **NFR/RPO (DEC-09)**: approvare il profilo di carico e scegliere tra PITR, backup ogni 15 min o RPO 6 h dichiarato; poi copia off-site cifrata e misure su staging (vedi `docs/nfr-calibration.md` §4).
5. **Security follow-up** (`docs/security-review.md` §5): major zod/Nest/vitest, MFA, revoca JWT, rate limit `/v1` e bootstrap, CSP, secret manager.
6. **Sblocchi esterni**: credenziale GitHub per push e CI (DEC-18, oggi bloccato), chiavi Stripe/SiteMinder/Resend per le prove live.
7. **Residui T4.2b**: quota `/v1` e worker webhook sono in-process (store condiviso e lock distribuito prima del multi-istanza); manca un limiter sul bootstrap tenant (security review §5).
8. **Complementi FR-06**: FR-06-04 (supplementi occupazione, sconti e promozioni non fiscali) consegnato; restano restrizioni per piano tariffario e calcolo tasse/imposte incluse (queste ultime bloccate da B.6).
9. **E2E multi-browser** (Firefox/WebKit) quando la UI stabilizza le superfici.

Aggiornare questo documento solo dopo aver verificato il checkout canonico e aver eseguito i controlli citati. Usare **PASS / FAIL / NON ESEGUITO** senza estendere il risultato oltre la copertura effettiva.
