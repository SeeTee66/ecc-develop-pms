# Backlog operativo — completamento RESMART PMS

Ordine deciso dal Product Owner il 2026-12-09. L'agente esegue **il primo item non spuntato**, con test veri, documentazione aggiornata e commit atomico, poi passa al successivo **senza chiedere conferma**. Si ferma solo per: credenziali/contratti mancanti, decisioni di policy non ancora prese, azioni irreversibili.

Regola: un item è `[x]` solo quando typecheck, lint, unit, integrazione, E2E e build sono verdi e `docs/project-status.md` è aggiornato.

## T1 — Complementi FR-06 (restrizioni di soggiorno)

- [x] FR-06-03 Restrizioni per data/camera/canale — stop-sell, min/max stay, CTA/CTD, anticipo minimo/massimo; precedenza esplicita (camera+canale > camera > struttura+canale > struttura), motivo verificabile su availability interna e pubblica, preventivo e rifiuto `STAY_RESTRICTED` su front desk e booking engine; migrazione `0026_date_restrictions` con RLS, audit e UI `/restrictions`; test `restrictions.spec.ts` (7 integrazione) + 9 unit domain + E2E dedicato
- [x] FR-06-06 Modifica batch in calendario — tabella `date_rates` (migrazione 0027, RLS) come livello esplicito notte per notte (camera calendario > struttura calendario > piano), `POST /calendar/preview` in sola lettura con confronto per data, totale variazione ed esiti create/update/remove/unchanged/skipped, `POST /calendar/apply` vincolato al token (`PREVIEW_STALE`), batch anche per restrizioni per canale; UI `/calendar`; test `calendar.spec.ts` (8 integrazione) + 17 unit domain + 3 E2E. Limite dichiarato: nessun invio ARI, `externalSynced: false`.
- [x] FR-06-04 Supplementi, sconti e promozioni (perimetro **non fiscale**) — tabella `rate_adjustments` (migrazione 0028, RLS) per supplemento occupazione (persone incluse, prezzo per persona extra, cap) e sconto/promozione (percentuale sul subtotale notti o importo fisso per notte) con finestra date, giorni, min notti, priorità e ritiro auditato; applicati dal loader unico del preventivo e congelati in `reservation_price_adjustments` anche per booking engine e gruppi; `subtotal` + righe = `total` esposto, rifiuto `ADJUSTMENT_EXCEEDS_SUBTOTAL` se le regole rendono il totale negativo; UI `/rates` con form regole e dettaglio nel preventivo; test `adjustments.spec.ts` (6 integrazione) + 13 unit domain + E2E dedicato. Imposte incluse/escluse e aliquote normative restano fuori e bloccate da B.6.
- [x] FR-06-02 Tariffe derivate — differenza fissa (minor units) o percentuale con segno (-100…+500), arrotondamento esplicito (none/up/down/nearest, default commerciale half-up), min/max applicati al risultato e catene risolte dal loader unico; schema `rate_plans` esteso (migrazione `0032_derived_rate_plans`, vincoli di forma e auto-riferimento, FK `on delete restrict`), `assertRatePlan` esteso; ritiro di un piano base ancora usato rifiutato con `RATE_PLAN_IN_USE`; UI `/rates` con form dedicato e spiegazione del piano base in lista; test `rates-derived.spec.ts` (5 integrazione) + 7 unit domain + E2E `rates-derived.spec.ts` (1: 110,00 + 10% = 121,00 × 3 notti = 363,00 EUR). Cicli rifiutati (`RATE_DERIVATION_CYCLE`), base mancante rifiutata (`RATE_DERIVATION_MISSING`).

## T3 — Differenziazione (in corso)

- [x] T3.1 CRM ospiti (anagrafica, consensi, GDPR)
- [x] T3.2 Pace/pickup su analytics
- [x] T3.3 Portale ospite (token, orario, richieste)
- [x] T3.4 Inbox messaggi staff↔ospite
- [x] T3.5 AI in sola lettura (riassunti/bozze, fallback, audit)
- [x] T3.6 Upselling su folio (catalogo offerte, vendita → addebito in cassa, audit)
- [x] T3.7 Sales e gruppi (blocchi camere multipli, allotment, contratto gruppo)
- [x] T3.8 RMS assistito (suggerimenti prezzo in sola raccomandazione, nessuna applicazione)
- [x] T3.9 Report operativi (performance housekeeping, forecast, segmenti)
- [x] T3.10 UI upselling da reception (FR-15-03/FR-15-04) — pagina `/upsells` con catalogo (prezzo, stato), creazione e ritiro offerta, vendita solo a soggiorni in casa con cassa aperta; addebito unico sul folio (`source: upsell`) e seconda vendita rifiutata con motivo; voce di navigazione. E2E `upsells.spec.ts` (1) sul flusso reale: 25,00 EUR su cassa a 100,00 → 125,00 EUR. Restano fuori booking engine/portale e registro email (solo API).
- [x] T3.11 UI registro email (T2.7) — pagina `/emails` in sola lettura (destinatario, oggetto, tipo, provider, stato, anteprima), limite 50 righe; corretto il difetto per cui l’action pubblica non inoltrava `guestEmail` alla prenotazione e quindi nessuna email di conferma veniva registrata dal booking web; E2E `emails.spec.ts` (1). Resta aperto il filtro della navigazione per ruolo.
- [x] T3.12 UI dettaglio prenotazione con snapshot prezzi (FR-02-02, FR-02-09) — pagina `/reservations/[id]` raggiungibile dal nome ospite in elenco: notti congelate riga per riga (data, importo), subtotale, righe supplemento/sconto, totale, stato pagamento, termini di cancellazione e link al portale ospite; 404 per prenotazione inesistente. Chiude il gap residuo "snapshot prezzo non esposto nella UI". E2E `reservation-detail.spec.ts` (1: 2 notti × 120,00 = 240,00 EUR sul totale congelato).
- [x] T3.13 FR-07-04 restrizioni consigliate — la policy di permanenza minima vive in `packages/domain/src/revenue.ts` (`suggestMinimumStay`: 3 notti da 95%, 2 da 85%, 1 su notte vuota senza pickup; silenzio su stop-sell, minimo gia in vigore o massimo incompatibile) e la tabella `restriction_suggestions` (migrazione `0031`, RLS) conserva l'avviso con minimo attuale e motivazione; API `GET|POST /revenue/restriction-suggestions` e `PATCH .../:id/dismiss`, sezione dedicata in `/revenue`; 9 unit domain + 8 integrazione (`revenue-restrictions.spec.ts`) + E2E revenue esteso. Nessuna scrittura su `date_restrictions`, nessuna applicazione automatica (A1).
- [x] T3.14 Utenti staff e navigazione per ruolo (FR-25-02 parziale, UX-01) — `GET /me` espone i permessi del ruolo derivati dall'unica mappa server-side; il menu mostra solo le aree consentite; `POST|GET /users` con `users.manage` (solo admin) e `users.read` (anche direttore), ruolo validato dal contratto, password bcrypt mai restituita, email globale univoca (`409 USER_EMAIL_TAKEN`), audit `user.created`, RLS per tenant e grant di colonna nella migrazione `0033`; UI `/users` con form e roster; test `users.spec.ts` (5 integrazione) + E2E `users.spec.ts` (1: admin crea un account housekeeping, il menu si riduce, l'URL diretto non espone dati). Restano fuori inviti, disattivazione account, MFA e revoca sessioni.

## T4 — Intelligenza avanzata (ordine DEC-16)

- [x] T4.1 Automation engine deterministico (regole autorizzate, esecuzione tracciata, nessuna spesa)
- [x] T4.2 API pubblica + webhook in uscita (firma, retry, log)
- [x] T4.2b Limiti operativi API pubblica e webhook — quota per chiave API (finestra 60 s, default 600/min, 429 `API_RATE_LIMITED` + `Retry-After`, header `x-ratelimit-*`, 401/403 non consumano quota) e worker periodico `WebhookDeliveryScheduler` che enqueue/rettenta le consegne in scadenza ogni 60 s con lo stesso percorso del dispatch manuale; test `api-key-rate-limit.spec.ts` (2) e caso scheduler in `integrations.spec.ts`
- [x] T4.3 Multi-proprietà / catene — consegnata con DEC-19…22 (opzione B). Storico blocco:: serve una decisione del Product Owner sul modello organizzazione/proprietà e sull'autorità dei grant cross-tenant prima di modificare l'invariante ARCH-01 (tenant = proprietà, RLS per tenant). Richiesta di decisione con opzioni e impatto: `docs/decision-request-T4.3.md` (DEC-19…DEC-22)

## Trasversali — prima del go-live (ordine DEC-17)

- [x] X.1 Backup/restore automatizzati + procedura DR documentata e provata — backup logico con manifest/checksum/cifratura AES-256-GCM, timer systemd 6h + retention 14g, restore provato riga per riga (RLS, sequence, FK, journal) su PostgreSQL reale; runbook in `docs/runbook-backup-restore.md`
- [x] X.2 Security review: threat model, dipendenze, segreti, OWASP top 10 — report in `docs/security-review.md`; remediation: guard SSRF webhook, rate limit login, anti formula-injection CSV, security headers API/web, override dipendenze (audit 25→7) e drizzle 0.45.4; test dedicati (security.spec.ts, e2e/security.spec.ts)
- [x] X.3 Test di carico e calibrazione NFR — harness `load-test.mjs` + `bench-seed.mjs`, misure reali su 26k e 508k righe (p95 48–50 ms, 0 errori; backup 10,9 s / restore 7,5 s), report in `docs/nfr-calibration.md` ed evidenze JSON; RPO 6h vs target 15 min resta decisione PO (DEC-09)
- [x] X.4a Onboarding e migrazione — analisi, mapping e riconciliazione (E2E-15, parte non bloccata) — contratto di esportazione versionato `resmart.legacy-export/1`, dry run in sola lettura che rifiuta riferimenti irrisolti, dettaglio notturno mancante (BR-07), doppie vendite già in casa (BR-06), duplicati di codice e saldi dichiarati che non quadrano; riconciliazione crediti/incassi per run; approvazione del cutover solo a zero bloccanti, con nota, attore e audit; migrazione `0030_migration_runs` con RLS; API `/migration/dry-runs|runs|approve`; UI `/migration`; test `migration.spec.ts` (7 integrazione) + 11 unit domain (package domain 13 file/130 test) + 2 E2E; contratto e limiti in `docs/legacy-migration.md`
- [ ] X.4b Applicazione dell'import legacy — **bloccata**: servono il campione reale di export (formato, campi, volumi) e la mappa codici del PMS legacy per scrivere e provare la fase di applicazione (camere, ospiti, prenotazioni con snapshot notturno, soggiorni, casse) in finestra notturna (DEC-23)
- [x] X.5 Documentazione utente e runbook operativo — manuale per ruolo (`docs/user-guide.md`), configurazione (`docs/configuration.md`), runbook di esercizio/incidenti/privacy (`docs/runbook-operations.md`), `README.md` e `docs/repo-structure.md` riallineato al codice reale
- [x] X.6 Tooling di migrazione per la produzione — comando `pnpm db:migrate` (`apps/api/scripts/db-migrate.mjs`) con migratore drizzle ufficiale, idempotente e coperto da `migrations.spec.ts` (DB vuoto ⇒ journal 25/25, seconda esecuzione `applied 0`); sostituisce il gap "nessun comando db:migrate" prima del go-live. Resta non coperto: creazione ruolo applicativo/grant del cluster (bootstrap separato) e backup pre-upgrade (X.1)

## Bloccati da terzi (non eseguibili dall'agente)

- [x] B.1 Push su origin + CI verde → deploy key SSH `resmart-deploy-ecc` (read/write); CI verde (run 48846472173)
- [ ] B.2 Stripe live → chiavi reali + validazione 3DS/rimborsi
- [ ] B.3 SiteMinder live → contratto + credenziali
- [ ] B.4 Resend live → API key + dominio verificato
- [ ] B.5 Fiscalità → deciso: nessun documento fiscale (DEC-06), non conforme, dichiarato
- [ ] B.6 Validazione legale/normativa (Alloggiati Web, imposta di soggiorno, statistica turistica)
