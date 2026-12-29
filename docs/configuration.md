# Configurazione e messa in esercizio — RESMART PMS

**Requisiti collegati:** FR-01-01 (organizzazione/proprietà), NFR-02 (segreti), NFR-03 (cifratura), NFR-09 (modalità degradate), ARCH-02 (hosting).
**Stato:** documenta solo variabili e procedure presenti nel codice. Non esistono ancora un file `.env` reale, un secret manager né un `db:migrate` dedicato: sono gap dichiarati, non istruzioni opzionali.

## 1. Variabili d'ambiente

Il file di riferimento è `.env.example` nella root. I valori tra parentesi quadre sono i default nel codice.

### API (`apps/api`)

| Variabile | Obbligatoria | Default | Uso |
|---|---|---|---|
| `DATABASE_URL` | sì | – | Connessione con ruolo **superuser** (migrazioni, operazioni amministrative, bootstrap tenant) |
| `DATABASE_APP_URL` | sì | – | Connessione con ruolo applicativo soggetto a RLS (`resmart_app`) |
| `JWT_SECRET` | sì | – | Firma dei token di sessione |
| `PORT` | no | `4000` | Porta HTTP dell'API |
| `ALLOW_TENANT_BOOTSTRAP` | no | – | Se `true` abilita `POST /tenants`. **Lasciare assente/false in produzione**: l'onboarding dei tenant va governato |
| `SECRET_ENCRYPTION_KEY` | consigliata | fallback `JWT_SECRET` | Chiave per cifrare i segreti webhook (AES-256-GCM). Usare una chiave dedicata e conservarla fuori dal repository |
| `PAYMENTS_PROVIDER` | no | `sandbox` | `sandbox` (offline, webhook firmati) o `stripe` |
| `PAYMENTS_WEBHOOK_SECRET` | in sandbox | `dev-sandbox-secret` | Segreto di firma dei webhook di pagamento |
| `STRIPE_SECRET_KEY` | con `stripe` | – | Chiave API Stripe. Mai committare |
| `EMAIL_PROVIDER` | no | `sandbox` | `sandbox` (scrive `email_log`) o `resend` |
| `RESEND_API_KEY`, `RESEND_FROM` | con `resend` | – | Credenziale e mittente verificato |
| `CHANNEL_PROVIDER` | no | `siteminder_sandbox` | `siteminder_sandbox` o `siteminder` |
| `SITEMINDER_API_URL`, `SITEMINDER_API_KEY` | con `siteminder` | – | Endpoint e chiave del channel manager |
| `AI_PROVIDER` | no | `sandbox` | `sandbox` (fallback deterministico) o `openai` |
| `OPENAI_API_KEY`, `OPENAI_MODEL` | con `openai` | modello `gpt-4o-mini` | Chiave EU/OpenAI e modello. Output AI in sola lettura (A1) |
| `AI_FORCE_FAILURE` | solo test | – | `1` forza il fallback: usato per verificare la degradazione, non in produzione |
| `WEBHOOK_ALLOW_PRIVATE_TARGETS` | no | – | `true` consente endpoint webhook su reti private/on-premise; il default blocca SSRF |
| `API_KEY_RATE_LIMIT_PER_MINUTE` | no | `600` | Quota per chiave API nella finestra di 60 s; al superamento 429 `API_RATE_LIMITED` con `Retry-After` |
| `WEBHOOK_SCHEDULER` | no | `on` | `off` spegne il worker periodico dei webhook (usato dai test) |
| `WEBHOOK_SCHEDULER_INTERVAL_MS` | no | `60000` | Intervallo del worker webhook, minimo 5000 ms |
| `AUTOMATION_SCHEDULER` | no | `on` | `off` spegne il worker periodico delle automazioni (retry, date relative, drenaggio eventi; usato dai test) |
| `AUTOMATION_SCHEDULER_INTERVAL_MS` | no | `60000` | Intervallo del worker automazioni, minimo 5000 ms |
| `AUTOMATION_RETRY_BASE_MS` | no | `60000` | Base del backoff esponenziale dei run falliti (base, 2×, …) |

### Web (`apps/web`)

| Variabile | Obbligatoria | Default | Uso |
|---|---|---|---|
| `API_URL` | sì in deploy | `http://127.0.0.1:4000` | URL server-side dell'API (non esposta al browser) |
| `SESSION_COOKIE_SECURE` | no | auto | `true` forza il cookie `Secure`. Il default lo attiva quando `x-forwarded-proto` è `https`; dietro TLS terminato dal proxy non serve impostarla |
| `WEB_APP_URL` | consigliata | `http://localhost:3200` | Base URL del frontend usata nei link degli inviti staff (FR-25-02) |

### Docker Compose / backup

| Variabile | Uso |
|---|---|
| `DB_SUPERUSER_PASSWORD` | Password del PostgreSQL del `docker-compose.yml` (default di sviluppo `resmart`; cambiarla in ogni ambiente reale) |
| `BACKUP_ENCRYPTION_KEY` | Cifratura AES-256-GCM dei backup (vedi `docs/runbook-backup-restore.md`) |
| `BACKUP_DIR` | Directory dei backup logici (default `backups/`, esclusa da Git) |

Regole: nessun segreto nel repository; `.env` è in `.gitignore`; `JWT_SECRET`, `SECRET_ENCRYPTION_KEY`, `DB_SUPERUSER_PASSWORD`, `BACKUP_ENCRYPTION_KEY` vanno generati casualmente e ruotati secondo policy. La rotazione di `BACKUP_ENCRYPTION_KEY` richiede di conservare la vecchia chiave finché esistono backup cifrati con essa.

## 2. Ruoli database e RLS

Due ruoli distinti:

1. **superuser applicativo** (`resmart`, da `DATABASE_URL`): crea schema, migra, esegue bootstrap e operazioni amministrative (`withAdmin`).
2. **ruolo applicativo** (`resmart_app`, da `DATABASE_APP_URL`): nessun `BYPASSRLS`; ogni query passa da `withTenant`, che imposta il GUC `resmart.tenant_id`. Le policy RLS fail-closed restituiscono zero righe senza tenant.

Il ruolo applicativo **non ha grant ampie** su tutte le colonne: `users` ha solo il grant di colonna della migrazione `0010`, e `tenants` non è leggibile direttamente. Le letture di nome/valuta/data aziendale passano da `withAdmin` (es. `GET /me`, portale ospite). Non allargare i grant per comodità: si rompe l'isolamento NFR-01.

Migrazioni: file SQL numerati in `apps/api/drizzle/` con journal `apps/api/drizzle/meta/_journal.json`. Applicare in ordine; il journal deve elencare ogni file (tag = nome file, `when` crescente), altrimenti il migratore ufficiale non lo esegue e QA-25 fallisce. Oggi l'applicazione in produzione va fatta con il migratore Drizzle o con il restore (`apps/api/scripts/pg-restore.mjs --migrations-dir apps/api/drizzle`); manca uno script `db:migrate` di primo livello.

## 3. Onboarding di una struttura

1. Predisporre database, ruoli e migrazioni (sopra).
2. Con `ALLOW_TENANT_BOOTSTRAP=true` (solo in ambiente controllato) creare il tenant:

```http
POST /tenants
{ "name": "Hotel Esempio", "timezone": "Europe/Rome", "currency": "EUR",
  "adminEmail": "admin@example.it", "adminPassword": "<almeno 8 caratteri>", "adminName": "Mario Rossi" }
```

La risposta contiene tenant (con `slug` per il booking engine), utente admin e token. Poi disabilitare il bootstrap.
3. Accedere alla console, censire camere (`/rooms`) e tariffe (`/rates`), verificare la checklist in `/onboarding`.
4. Pubblicare il booking engine su `/book/<slug>` e distribuire il link.
5. Solo dopo contratto e credenziali: attivare i provider reali (sezione 4) e provare in sandbox prima del live.

## 4. Provider: stato reale

| Provider | Adapter | Stato |
|---|---|---|
| Pagamenti | Stripe | Scritto, **mai eseguito** in CI (nessuna chiave). Sandbox usata da test e UI |
| Channel manager | SiteMinder | Scritto, **mai eseguito**. Sandbox offline usata da test e UI |
| Email | Resend | Scritto, **mai eseguito**. Sandbox scrive su `email_log` |
| AI | OpenAI | Scritto, **mai eseguito**. Sandbox con fallback deterministico |
| Fiscalità | nessuno | Escluso per decisione (DEC-06): solo documenti non fiscali ed export |

Attivare un provider significa: credenziali in variabili d'ambiente fuori dal repository, una prova sandbox documentata, poi una prova live **separatamente autorizzata**. Nessuna delle prove live è stata eseguita.

## 5. Hosting

- **API + PostgreSQL**: VPS Linux con Docker Compose (ARCH-02). Il `docker-compose.yml` attuale avvia **solo PostgreSQL 16**: non esistono ancora Dockerfile per API e web né un reverse proxy TLS. API e web si avviano oggi con Node (`dist/main.js`) e `next start`.
- **Web**: può stare su Vercel (ARCH-02); in quel caso `API_URL` deve puntare all'API raggiungibile e il cookie `Secure` è attivato da `x-forwarded-proto`.
- **Hosting e provider UE** (DEC-07): verificare regione del VPS, del database e dei provider prima del go-live; DPA e residenza dati restano da validare.
- **TLS**: terminare HTTPS davanti a web/API; senza TLS il cookie di sessione non è `Secure` e le credenziali viaggiano in chiaro.

## 6. Backup

Timer systemd ogni 6 ore, retention 14 giorni, verifica post-backup: installazione e drill in `docs/runbook-backup-restore.md`. L'RPO effettivo è l'intervallo del timer (6 h); il target di 15 minuti è una decisione aperta (DEC-09).

## 7. Limiti noti di configurazione

- `pnpm db:migrate` è consegnato (X.6); vedi §2 per i limiti (ruolo applicativo e grant del cluster restano bootstrap separato).
- `docker-compose.yml` non avvia API/web, non esistono Dockerfile applicativi e non c'è un reverse proxy TLS.
- Rate limit per chiave API e worker webhook sono consegnati (T4.2b); restano in-process e per istanza.
- MFA e CSP non sono implementati (follow-up in `docs/security-review.md`); la revoca delle sessioni è consegnata (T3.15, sessioni in PostgreSQL) e gli inviti staff usano `WEB_APP_URL` per costruire il link (T3.16).

## 8. Connettori e pausa (FR-25-06)

La console /integrations riporta per SiteMinder (ARI), Resend (email), OpenAI (AI), Stripe (pagamenti) e webhook la modalità (sandbox/live dedotta da CHANNEL_PROVIDER, EMAIL_PROVIDER, AI_PROVIDER, PAYMENTS_PROVIDER), l ultimo evento/successo/errore e i tentativi/errori delle ultime 24 ore, letti dai rispettivi log con RLS.

Admin e duty manager possono mettere in pausa, con motivo obbligatorio, i soli connettori in uscita: l invio ARI risponde 409 CONNECTOR_PAUSED, le email sono registrate con stato suppressed senza essere inviate, l AI salta la chiamata al modello e usa il fallback deterministico. Stripe e webhook si configurano solo da ambiente e rispondono CONNECTOR_NOT_PAUSABLE.
