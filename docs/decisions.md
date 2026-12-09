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

## Default proposti — ANCORA DA CONFERMARE

Restano aperti; sono reversibili (l'interfaccia connettore resta multi-provider) ma vanno confermati **prima di scrivere i relativi adapter**.

| ID | Decisione | Default proposto |
|---|---|---|
| DEC-07b | Provider AI (Resmart AI, default assistivo A1) | OpenAI con elaborazione dati in UE; mai bypass delle regole deterministiche (serve da T3) |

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
