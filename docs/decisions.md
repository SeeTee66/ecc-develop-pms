# Registro decisioni — Resmart PMS

Formalizzato il 2026-12-05 (sessione Hermes, profilo `ecc-develop`).
Fonte: specifica §11 (`DEC-01…15`) + decisioni di architettura emerse in sessione.

Stati:
- ✅ **APPROVATA** — scelta confermata dall'utente, non riaprire
- ⏳ **DEFAULT PROPOSTO** — da confermare (domande scadute senza risposta); reversibile a livello di contratto
- ⏸ **RIMANDATA** — si decide alla tranche indicata, non blocca T0

## Approvate in sessione 2026-12-05

| ID | Decisione | Scelta approvata | Impatto |
|---|---|---|---|
| DEC-01 | Segmento target e Paesi al lancio | Solo Italia: hotel indipendenti e piccole strutture (10–500 camere) | UX, adempimenti IT, perimetro P1; multi-valuta e multi-timezone completi fuori scope al lancio |
| DEC-02 | Forma dell'architettura | Monorepo pnpm: `apps/api` (NestJS) + `apps/web` (Next.js) + package condivisi | vedi `docs/repo-structure.md` |
| DEC-04 | Policy pricing, overbooking, hold, cancellazione | Default prudenti: overbooking disabilitato, hold 24h (configurabile per proprietà), niente modifiche retroattive non autorizzate | T1: regole inventario e prenotazioni; tutto configurabile, mai hard-coded |
| DEC-05 | Business date, addebiti e chiusura | Business date = giorno calendario locale della proprietà, chiusura a mezzanotte; no-show e correzioni solo con autorizzazione | T0: modello dati (`business_date` esplicito, timezone per proprietà) |
| DEC-07 | Privacy e residenza dati | Solo UE: hosting e provider in UE, GDPR come baseline | T0: retention, consensi; vincola hosting (ARCH-02) e provider AI |
| DEC-13 | Semantiche al lancio (day-use, unità collegate, multi-valuta, loyalty, MICE) | Nessuna: modello minimo senza semantiche implicite | T0/T1: inventario e prenotazioni a semantica standard; le altre funzioni restano fuori scope finché non approvate |

## Nuove decisioni di architettura (non presenti nella specifica)

| ID | Decisione | Scelta approvata |
|---|---|---|
| ARCH-01 | Isolamento multi-tenant (NFR-01) | Single PostgreSQL + RLS: `tenant_id` su tutte le tabelle, enforcement a livello DB (ruolo app con `SET app.tenant_id`); verificato server-side |
| ARCH-02 | Hosting | Linux VPS + Docker Compose per API e database; frontend Next.js su Vercel (o stesso VPS) |

## Approvate il 2026-12-09 (sblocco T2)

| ID | Decisione | Scelta approvata | Note |
|---|---|---|---|
| DEC-03a | PSP principale | **Stripe in sandbox**, dietro interfaccia multi-provider | Nessuna chiave reale: adapter sandbox, importi in unità minori, webhook firmati da implementare prima del live |
| DEC-03b | Channel manager iniziale | **SiteMinder** (aggregatore) | Adapter dietro porta; nessuna credenziale reale in repo |
| DEC-03c | Comunicazioni | **Solo Resend (email)**; Twilio/SMS rimandati | Inbox nativa, trasporto via provider |
| DEC-06 | Fiscalità | **Nessun provider fiscale in T2**: solo documenti non fiscali + export per il commercialista | Il prodotto **non è commercializzabile come fiscalmente conforme** finché non si sceglie un provider e si valida la normativa |

## Confermate (9–11 dicembre 2026)

| ID | Decisione | Scelta del Product Owner | Conseguenza dichiarata |
|---|---|---|---|
| DEC-06 | Fiscalità | **Nessun documento fiscale**: solo documenti non fiscali + export per il commercialista | Il prodotto **non è conforme fiscalmente** e non è vendibile in Italia così com'è: la scelta è consapevole e resta scritta |
| DEC-03a/b/c | Provider live | Sandbox finché non arrivano credenziali/contratti | Stripe, SiteMinder e Resend live restano **NON ESEGUITI** |
| DEC-07b | AI | **Sola lettura**: riassunti e bozze con audit, fallback, valutazioni; nessuna azione autonoma | Nessuna modifica a inventario, prezzi, ruoli o denaro da parte dell'AI |
| DEC-08 | Soglie monetarie AI | Livello A1 assistivo, **zero spesa autonoma** | Ogni spesa futura richiede una nuova decisione |
| DEC-16 | Priorità T4 | **Automation engine deterministico** prima degli altri pilastri | Regole autorizzate e reversibili, nessuna azione non tracciata |
| DEC-17 | Requisiti trasversali | **Disaster recovery + backup/restore + security review** prima del go-live | Da eseguire prima di definire il prodotto commercializzabile |
| DEC-19 | Modello multi-proprietà | **B**: organizzazione sopra il tenant, RLS invariata, aggregazione applicativa | Rischio basso; ARCH-01 intatto; nessuna migrazione di massa delle tabelle |
| DEC-20 | Autorità dei grant cross-proprietà | **solo admin di organizzazione**, con codice di consenso monouso emesso dall'admin della struttura | Una struttura non può essere aggregata senza il suo consenso; revoca in qualsiasi momento |
| DEC-21 | Identità utente | **per organizzazione**: un utente può appartenere a più organizzazioni | `organization_members` separata dai ruoli di struttura |
| DEC-22 | Tempistica T4.3 | **post-lancio**, con deroga dichiarata a FR-25-01 (P1) | Il lancio single-property resta possibile |
| DEC-23 | Cutover migrazione legacy | **big bang** in finestra notturna, vecchio sistema spento | Resta bloccato dal campione di export reale (X.4) |
| DEC-24 | RPO (DEC-09) | **rimandato alla fase di produzione** | Il RPO reale resta 6h finché non si decide PITR/backup 15 min; dichiarato |
| DEC-27 | Feed Google Hotel Ads | **pull** con token per proprietà, prezzo dal loader unico e `NoVacancy` quando la camera non è vendibile | Scelta del Product Owner (13/12/2026, "procedi con i 3 pezzi"). Il feed è verificabile in ogni sua parte; l'attivazione commerciale richiede Hotel Center + Hotel List Feed, fuori dal perimetro del codice |
| DEC-26 | Canali: niente channel manager in casa | **iCal bidirezionale + feed Google + API inbound**, SiteMinder resta un adapter opzionale dietro `CHANNEL_MANAGER` | Scelta del Product Owner (13/12/2026): un channel manager proprietario richiede contratti e certificazione OTA e non è sostenibile; iCal copre l'anti-doppia-vendita, il booking engine copre la vendita diretta. L'adapter SiteMinder resta nel codice e si attiva con `CHANNEL_PROVIDER=siteminder` |
| DEC-25 | Secondo fattore (MFA) | **TOTP** (app authenticator) con 8 codici di recupero monouso, attivabile da ogni utente e fortemente raccomandato per admin/direttore | Nessuna dipendenza esterna né costo SMS; WebAuthn resta possibile in futuro senza rompere l'enrolment esistente. Adottato come default sotto il mandato di esecuzione continua: reversibile con una decisione contraria |

| DEC-18 | Push/CI | Push su `main` autorizzato dal Product Owner | **ESEGUITO** il 2026-12-11: deploy key SSH `resmart-deploy-ecc` (read/write) sul repo; primo push di 64 commit; CI GitHub verde sui commit successivi (run 48846472173, 48897469840) |

## Rimandate alla tranche indicata (non bloccanti per T0)

| ID | Decisione | Tranche | Nota |
|---|---|---|---|
| DEC-08 | Soglie monetarie AI | T3/T4 | Default: A1 assistivo, nessuna spesa autonoma |
| DEC-09 | SLA, capacità, performance | T2/T3 | NFR come input di calibrazione, non SLO impegnativi |
| DEC-10 | Piano commerciale e pricing SaaS | T3/T4 | — |
| DEC-11 | UX finale e workflow | T2/T3 | Validazione con utenti reali; i contratti UX della specifica valgono fino ad allora |
| DEC-12 | Strategia migrazione e continuità | T2/T3 | E2E-15: import da PMS legacy senza downtime operativo |
| DEC-14 | KPI e baseline di valore | T3 | Analytics |
| DEC-15 | Policy provider offline | T2/T4 | Degradazione esplicita, mai silenzio |

**Richieste di decisione aperte:** nessuna su T4.3 — DEC-19…DEC-22 sono state approvate dal Product Owner l'11 dicembre 2026 e T4.3 è consegnata (commit `f90001c`). `docs/decision-request-T4.3.md` resta come documento di confronto storico.
