# Runbook operativo — RESMART PMS

**Perimetro:** esercizio quotidiano, guasti, modalità degradate, incidenti di sicurezza e privacy, aggiornamenti. Requisiti collegati: NFR-09 (operatività degradata), NFR-11 (osservabilità, parziale), NFR-12 (audit), NFR-15 (privacy), NFR-16 (migrazioni), BR-26 (fallback manuale).
**Stato:** procedure scritte sul comportamento reale del codice. Le parti non implementate sono marcate come gap; nessun contatto o SLA inventato.

## 1. Controlli di apertura giornata

1. Aprire `/` e verificare la data aziendale nell'header.
2. `/close` deve mostrare l'ultima chiusura registrata della giornata precedente. Se la data non è avanzata, la chiusura è incompleta: rieseguirla (è riprendibile).
3. `/housekeeping` mostra le attività aperte; `/planning` mostra arrivi e blocchi.
4. Backup: verificare l'esito dell'unità `resmart-backup` (`systemctl status resmart-backup`, journal); dettagli in `docs/runbook-backup-restore.md`.
5. Se il passo 1 dà errore di login o 5xx, passare a §3.

## 2. Chiusura giornata

- Ruoli: admin, duty manager, accounting.
- La chiusura posta le notti, riconcilia e avanza la data **una sola volta**. Se si interrompe, rilanciare `POST /close` (pulsante in `/close`): non duplica addebiti (QA-10).
- Un errore persistente va riportato con data aziendale, messaggio esatto e `runId` visibile in pagina. Non forzare la data a mano nel database: è un'operazione non autorizzata e rompe l'invariante DEC-05.

## 3. Guasti e modalità degradate

### 3.1 API non risponde

Sintomo: la web reindirizza al login, chiamate `curl` falliscono.

1. Verificare il processo (`systemctl status` del servizio o `node dist/main.js`) e la porta (`ss -ltnp | grep 4000`).
2. Verificare PostgreSQL (`pg_isready`), poi `GET /me` senza token: un **401 strutturato** significa API viva; timeout/connessione rifiutata no.
3. Riavviare l'API solo dopo aver letto il log. La sessione è un JWT firmato con `JWT_SECRET`: se il segreto è cambiato, tutti gli utenti devono rifare login (comportamento atteso).
4. Se il DB è irraggiungibile, seguire il restore (`docs/runbook-backup-restore.md`). Nel frattempo: registrazioni cartacee di arrivi/partenze e incassi, con riconciliazione successiva; **non** confermare disponibilità né incassi in un sistema non aggiornato (NFR-10).

### 3.2 Pagamenti / PSP

- `PAYMENTS_PROVIDER=sandbox` è il default: nessun addebito reale, webhook firmati localmente.
- Con Stripe attivo e PSP indisponibile: l'intento non deve essere considerato incassato. Registrare l'incasso manuale solo dopo verifica sull'estratto del provider; i pagamenti in stato incerto restano in coda di riconciliazione. Nessun retry deve creare un secondo addebito.
- Un webhook duplicato è idempotente per `eventId`: non conferma due volte.
- Rimborsi: mai automatici. Richiedono autorizzazione e restano tracciati.

### 3.3 Channel manager (SiteMinder)

- Un invio ARI fallito non cambia l'inventario interno: il PMS resta autorevole. La pagina `/planning` registra l'esito dell'invio.
- Se l'OTA non riceve aggiornamenti, il rischio è di vendita esterna su inventario già venduto: avvisare la direzione, sospendere le vendite OTA secondo la policy dell'hotel e riconciliare manualmente. Non esiste una promessa di rischio OTA nullo (DEC-15).
- `SITEMINDER_API_URL/KEY` mancanti ⇒ adapter sandbox; nessun traffico esterno.

### 3.4 Email / Resend

- Default sandbox: i messaggi sono registrati in `email_log` con stato `recorded`, **non** `sent`. Non leggere `recorded` come consegna.
- Con Resend attivo e down, l'invio risulta `failed` con codice `RESEND_<status>`; il messaggio resta nel thread e visibile nel portale ospite. Ricontattare l'ospite per altra via e reinviare quando il provider torna disponibile.
- Non esistono retry automatici delle email.

### 3.5 AI

- `AI_PROVIDER=sandbox` produce un fallback deterministico. `AI_FORCE_FAILURE=1` simula il guasto.
- L'AI è in sola lettura (A1): un guasto o un output scadente non blocca prenotazioni, check-in, cassa o chiusura. In caso di risposta sospetta, scartarla e procedere manualmente; l'audit conserva provider e stato del suggerimento.
- Mai incollare dati personali non necessari nei prompt; nessuna azione AI è autoritativa.

### 3.6 Webhook in uscita

- Consegna fallita (timeout 10 s, 408/429/5xx/rete): stato `pending`, retry a 1 m, 5 m, 30 m, 2 h, massimo 5 tentativi.
- 4xx diversi da 408/429: `failed` permanente. 410: endpoint disattivato.
- Il drain è **manuale** (`POST /integrations/webhooks/dispatch` o pulsante in `/integrations`): non c'è scheduler. Se il registro cresce, eseguire il dispatch e poi retry/replay dal registro (replay entro 30 giorni).
- Ricevitore dell'hotel irraggiungibile a lungo: disattivare l'endpoint per fermare i tentativi e riattivarlo dopo la correzione; il replay ricrea una nuova consegna senza alterare l'originale.

### 3.7 Automazioni

- Il kill switch (pausa tenant) ferma le nuove esecuzioni; le regole producono solo task e non toccano prezzi, pagamenti o inventario.
- Un'esecuzione parziale resta nel registro `automation_runs`; correggere manualmente il task mancante, non rilanciare in loop (idempotenza per causa).

### 3.8 Login bloccato (429)

- Limiter in-memory: 10 fallimenti per (IP, account) e 50 per IP in 5 minuti; risposta 429 con `Retry-After`.
- Attendere la finestra indicata. Un intero ufficio dietro lo stesso IP può raggiungere il limite per errori ripetuti: verificare le credenziali prima di riprovare.
- Il contatore è per processo: un riavvio lo azzera. Non è un controllo distribuito (gap dichiarato).

## 4. Incidenti di sicurezza

1. **Contenimento:** revocare la chiave API interessata da `/integrations`; disattivare l'endpoint webhook compromesso; ruotare il segreto webhook (la rotazione invalida subito il precedente).
2. **Sessioni:** cambiare `JWT_SECRET` invalida tutti i token (logout globale). È un'azione che richiede autorizzazione del Product Owner. Se `SECRET_ENCRYPTION_KEY` non è impostata, i segreti webhook sono cifrati con una chiave derivata da `JWT_SECRET`: impostare una chiave dedicata e ruotare i segreti webhook prima di cambiare `JWT_SECRET`.
3. **Segreti:** ruotare `SECRET_ENCRYPTION_KEY` rende illeggibili i segreti webhook esistenti: ruotarli prima e conservare la vecchia chiave per la migrazione dei dati cifrati. Ruotare `BACKUP_ENCRYPTION_KEY` solo conservando la vecchia chiave finché esistono backup cifrati con essa.
4. **Evidenze:** raccogliere `audit_log`, log applicativi e registro consegne; non copiare PII nei ticket. L'audit è append-only: non modificarlo.
5. **Escalation:** il Product Owner decide su notifica e comunicazioni. Non contattare autorità o clienti senza autorizzazione.

## 5. Data breach / richieste privacy (NFR-15)

- Il PMS non invia notifiche automatiche. La procedura è manuale e va validata legalmente prima del go-live.
- **Rilevazione → contenimento → valutazione del rischio → notifica all'autorità entro 72 ore se dovuta → informazione degli interessati se rischio elevato.** Le scadenze e le modalità vanno confermate con il consulente privacy: qui non si inventano adempimenti.
- Conservare: cosa è successo, categorie e volume di dati, misure adottate, valutazione del rischio. Usare l'audit e i log senza estrarre dati non necessari.
- Richieste dell'interessato: accesso/portabilità tramite export; rettifica sull'anagrafica; cancellazione tramite **anonimizzazione** in `/guests`, che conserva lo storico di prenotazioni e conti (obblighi contabili) eliminando i dati identificativi.
- Consensi: registrati come evidenza (fonte + data); la revoca esclude le comunicazioni ma non cancella lo storico.

## 6. Aggiornamenti e migrazioni

1. Backup verificato prima di ogni upgrade (`pnpm --filter @resmart/api db:backup`, verifica con `db:backup:verify`).
2. Nuove migrazioni: file SQL in `apps/api/drizzle/` **con voce nel journal** `meta/_journal.json` (tag = nome file, `when` crescente). Senza journal il migratore non le esegue e QA-25 fallisce.
3. Applicare con `pnpm db:migrate` (`DATABASE_URL` con diritti DDL): il comando usa il migratore drizzle ufficiale, stampa `applied N migration(s); journal N/total` ed è idempotente. Verificare i conteggi e i saldi dopo l’upgrade. Il test `migrations.spec.ts` (QA-25) prova round-trip, upgrade e il comando CLI su PostgreSQL reale.
4. Rollback: preferire roll-forward con una nuova migrazione correttiva; un ripristino da backup perde i dati successivi al backup. La strategia va decisa caso per caso con il Product Owner.
5. Non modificare a mano le tabelle in produzione. Le correzioni eccezionali richiedono autorizzazione, audit e una migrazione versionata.

## 7. Osservabilità: cosa esiste e cosa manca

Esistono: log applicativi su stdout, audit append-only consultabile (admin/duty manager), registro consegne webhook, stato chiusura e ledger automazioni, misure di carico in `docs/nfr-calibration.md`.

**Mancano** (gap NFR-11): metriche esposte, tracing, alerting, dashboard di lag code/webhook e healthcheck sintetici. Fino ad allora il controllo è manuale (§1) e la sorveglianza è affidata all'infrastruttura. Non descrivere questi controlli come attivi.

## 8. Escalation

- **Product Owner:** decisioni di policy, provider, fiscalità, notifiche di incidente, azioni irreversibili.
- **Responsabile tecnico/infrastruttura:** accesso al VPS, PostgreSQL, certificati TLS, backup off-site.
- **Consulente privacy/legale:** valutazione data breach, informativa, retention, adempimenti italiani (Alloggiati Web, statistica turistica, imposta di soggiorno).

I nominativi e i contatti operativi non sono definiti nel repository: vanno inseriti nel piano di esercizio dell'hotel prima del go-live. Nessun SLA è approvato (DEC-09).
