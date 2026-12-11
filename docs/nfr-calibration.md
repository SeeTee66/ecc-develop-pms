# NFR calibration — misure di carico, backup e restore (X.3, NFR-05/06/07/08)

**Scopo:** sostituire i target "proposti" con **misure reali** su dataset sintetici, senza dichiarare
SLO che il Product Owner non ha approvato (DEC-09: NFR come input di calibrazione).
**Data:** 11 dicembre 2026, checkout `/opt/data/ecc-develop-pms`.
**Ambiente:** singolo host, Node 26.12.1, PostgreSQL embedded 19 avviato dallo stesso processo,
API NestJS compilata (`dist/main.js`), nessun proxy TLS, nessun altro carico. **Non** è un ambiente
di produzione né hardware rappresentativo.

## 1. Dataset

| Dataset | Camere | Prenotazioni | Soggiorni/folios | Movimenti folio | Righe totali | Backup |
|---|---|---|---|---|---|---|
| A — "proprietà piccola" | 300 | 600 | 600 | 24.000 | 26.102 | 9,7 MB |
| B — "10× volume" | 600 | 1.200 | 1.200 | 504.000 | 508.204 | 185 MB |

Generati con `apps/api/scripts/bench-seed.mjs` (SQL diretto, dati sintetici, un tenant per dataset).
Il dataset B è ottenuto aggiungendo un secondo tenant da 300 camere/480.000 movimenti al database del
primo: serve a misurare la scalatura di restore e query con una tabella `folio_movements` grande.

## 2. Carico API

Comando (identico per A e B, B punta all'API sul database ripristinato):

```bash
node apps/api/scripts/load-test.mjs --url http://127.0.0.1:4401 \
  --email bench@resmart.test --password bench-password-1 --concurrency 10 --duration 20
```

10 worker concorrenti, 20 secondi, letture autenticate su: `/rooms`, `/reservations`,
`/availability?from=…&to=…`, `/planning?from=…&to=…`, `/analytics/kpis?from=…&to=…`.

### Dataset A — 8.491 richieste, 0 errori, 424 req/s aggregati

| Endpoint | p50 ms | p95 ms | p99 ms | max ms |
|---|---|---|---|---|
| `GET /rooms` | 13,5 | 36,6 | 45,9 | 53,4 |
| `GET /reservations` | 34,2 | 60,3 | 68,8 | 76,2 |
| `GET /availability` | 20,6 | 43,6 | 52,1 | 62,2 |
| `GET /planning` | 19,8 | 44,7 | 52,1 | 62,4 |
| `GET /analytics/kpis` | 16,4 | 39,3 | 50,4 | 61,3 |
| **aggregato** | **20,1** | **48,6** | **60,8** | — |

### Dataset B — 8.275 richieste, 0 errori, 413 req/s aggregati

| Endpoint | p50 ms | p95 ms | p99 ms | max ms |
|---|---|---|---|---|
| `GET /rooms` | 13,0 | 35,1 | 45,0 | 66,2 |
| `GET /reservations` | 35,7 | 62,9 | 74,8 | 116,2 |
| `GET /availability` | 20,8 | 45,2 | 55,5 | 97,6 |
| `GET /planning` | 21,5 | 45,0 | 54,4 | 96,9 |
| `GET /analytics/kpis` | 16,5 | 38,2 | 50,3 | 92,1 |
| **aggregato** | **20,6** | **50,3** | **63,6** | — |

**Lettura onesta:** a 20× il volume di movimenti le latenze restano nella stessa fascia (p95 48→50 ms).
Non è una prova di scalabilità oltre questo punto né delle scritture (booking, folio, close), che non
sono state caricate. Il confronto con NFR-06 (p95 ≤ 500 ms sulle letture core) mostra un margine
elevato **su questo host**, ma TLS, proxy, hardware condiviso e dataset reali cambiano il numero.

## 3. Backup e restore (RTO misurato)

Comandi:

```bash
node apps/api/scripts/pg-backup.mjs --url "$DATABASE_URL" --out <dir>
node apps/api/scripts/pg-create-db.mjs --url "$ADMIN_URL" --name <drill>
node apps/api/scripts/pg-restore.mjs --dir <dir> --url "$TARGET_URL"
```

| Operazione | Dataset A | Dataset B |
|---|---|---|
| Backup completo (misura parete) | 0,64 s | **10,9 s** |
| Restore completo su DB vuoto (migrazioni + dati + sequence + verifica conteggi) | 0,64 s | **7,5 s** |
| Dimensione backup | 9,7 MB | 185 MB |
| Righe | 26.102 | 508.204 |

Il restore di B ha caricato l'intero file in memoria (batch di insert da 500 righe): con 185 MB il
processo resta sostenibile, ma è un limite dichiarato del formato (`runbook-backup-restore.md` §8) da
rivalutare oltre ~1 GB.

**RTO:** la parte automatica (ripristino dati) è 7,5 s per 508k righe. L'RTO completo include
provisioning del cluster, creazione del ruolo applicativo, cutover, smoke test e riabilitazione degli
scheduler: **non misurato** perché richiede l'infrastruttura reale. Il target NFR-08 (≤ 4 h) non è
verificato né confutato.

## 4. RPO — decisione aperta, non un numero misurato

`ops/backup/resmart-backup.timer` esegue un backup ogni 6 ore ⇒ **RPO operativo 6 h**. Il target
proposto NFR-08 è **15 minuti**: non è raggiunto da backup logici completi a questa cadenza.
Opzioni (richiedono decisione del Product Owner, DEC-09):

1. **PITR**: archiviazione WAL + base backup periodico (`pg_basebackup`/`pgBackRest`) → RPO ~minuti,
   RTO più lungo e più complesso; richiede spazio e un tool aggiuntivo.
2. **Backup logici ogni 15 minuti** con retention ridotta → semplice, RPO 15 min, ma più I/O e più
   copie da gestire; il restore resta completo.
3. **Accettare formalmente RPO 6 h** per il lancio, con copia off-site giornaliera.

Nessuna opzione è implementata oltre alla 3 (timer 6 h + copia locale). La scelta è di prodotto/infra.

## 5. Cosa resta NON misurato

- Scritture concorrenti: creazione prenotazioni, hold del booking engine, chiusura giornaliera, webhook dispatch.
- Latenza verso provider esterni (Stripe/SiteMinder/Resend), esclusi per assenza di credenziali.
- API pubblica `/v1` sotto carico e rate limiting (non esiste ancora un limite).
- TLS/proxy, hardware di produzione, rete reale, più repliche API.
- Durata di un restore con WAL/PITR (non implementato).

## 6. Raccomandazioni verificabili

1. Approvare un **profilo di carico** (dataset, concorrenza, durata, hardware) e registrarlo in `docs/decisions.md`; solo allora questi numeri diventano un SLO.
2. Decidere la strategia RPO (§4) prima del go-live.
3. Aggiungere un carico sulle **scritture** e sull'API `/v1`, incluse le corse sull'ultima camera.
4. Ripetere le misure su staging con TLS e hardware target; conservare il JSON di `load-test.mjs` come evidenza per build.
5. Spostare i contatori del login e i rate limit su uno store condiviso quando l'API avrà più repliche.
