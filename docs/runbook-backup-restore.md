# Runbook — Backup, restore e disaster recovery (X.1, NFR-08, DEC-17)

**Ambito:** checkout canonico `/opt/data/ecc-develop-pms`. Riguarda i dati PostgreSQL del PMS
(ospiti, prenotazioni, soggiorni, cassa, audit, automazioni, chiavi API e webhook).
**Stato:** implementato e provato con dati sintetici su PostgreSQL embedded; **nessuna prova su
produzione o volumi reali** è stata eseguita (non esistono ancora ambienti reali).
**Requisito di riferimento:** NFR-08 — *RPO ≤ 15 min e RTO ≤ 4 h proposti* (valori da calibrare,
DEC-09). Questo runbook fornisce backup logici verificati e una procedura di restore provata; **non**
fornisce ancora PITR/WAL, quindi l'RPO reale è l'intervallo del timer, non 15 minuti (vedi §8).

## 1. Cosa contiene un backup

| Incluso | Escluso |
|---|---|
| Tutte le tabelle `BASE TABLE` degli schemi applicativi (escluso `drizzle`), riga per riga | Ruoli del cluster (`resmart_app`) — sono a livello cluster e vanno creati dal secret store |
| Valori di identità (`audit_log.id`, `outbox.id`) e ripristino delle sequence | Estensioni installate nel sistema operativo |
| Manifest con SHA-256 per file, impronta dello schema, versione server, tag delle migrazioni | WAL/PITR, cioè cambiamenti avvenuti *dopo* il backup |
| (Opzionale) cifratura AES-256-GCM con passphrase | File del sistema operativo, log, segreti applicativi fuori dal DB |

Il backup è preso in **una sola transazione `REPEATABLE READ`**: tutte le tabelle provengono dallo
stesso istante logico, quindi non può contenere una prenotazione senza il suo tenant.

Formato: `data/<schema>.<tabella>.jsonl`, una riga JSON per riga, **prodotta da PostgreSQL**
(`jsonb_build_object(to_jsonb(campo))`). Le date restano testo identico a quello memorizzato: nessuna
conversione JavaScript può spostare una data di check-in di un giorno per effetto del fuso orario.
I `bigint`/`numeric` passano come testo per non perdere precisione oltre 2^53.

## 2. Comandi

Tutti i comandi girano con **credenziale superuser o owner**: un backup deve leggere ogni tenant,
mentre il ruolo applicativo `resmart_app` è filtrato da RLS. Non usare `DATABASE_APP_URL`.

```bash
# Backup (directory nuova; timestamp nel nome)
pnpm --filter @resmart/api db:backup -- --url "$DATABASE_URL" --out "/var/backups/resmart/resmart-$(date -u +%Y-%m-%dT%H-%M-%SZ)"

# Con cifratura (passphrase mai su riga di comando in produzione: usare l'env)
BACKUP_ENCRYPTION_KEY="…" pnpm --filter @resmart/api db:backup -- --url "$DATABASE_URL" --out /var/backups/resmart/resmart-…

# Verifica senza toccare un database (manifest + checksum di ogni file)
pnpm --filter @resmart/api db:backup:verify -- --dir /var/backups/resmart/resmart-…

# Restore su un database VUOTO
BACKUP_ENCRYPTION_KEY="…" pnpm --filter @resmart/api db:restore -- \
  --dir /var/backups/resmart/resmart-… --url "postgres://resmart:***@db-host:5432/resmart"
```

Opzioni utili:

- `--prune <giorni>` (backup) o `BACKUP_RETENTION_DAYS`: cancella le directory `resmart-*` più vecchie
  nella stessa cartella padre.
- `--latest <cartella>` (restore): usa il backup più recente con un manifest valido; utile per il drill.
- `--verify-only` (restore): non apre connessioni, verifica solo integrità e cifratura.
- `--force` (restore): consente un target non vuoto. **Sconsigliato**: serve solo per ambienti
  dichiaratamente usa-e-getta.

## 3. Automazione installata

- L'automazione è nei file `ops/backup/` (systemd timer + unità di verifica).
- `ops/backup/resmart-backup.service`: esegue backup + verifica immediata del backup appena creato
  (`ExecStartPost`). Se la verifica fallisce, l'unità fallisce e il problema è visibile.
- `ops/backup/resmart-backup.timer`: ogni 6 ore alle :17 UTC (`Persistent=true` recupera un'esecuzione
  persa). **RPO operativo = 6 h** finché X.3 non calibra intervallo e volumi.
- `ops/backup/backup.env.example`: variabili richieste; copiare in `/etc/resmart/backup.env` con
  permessi `600`, `DATABASE_URL` superuser e `BACKUP_ENCRYPTION_KEY` dal secret manager.

```bash
cp ops/backup/resmart-backup.* /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now resmart-backup.timer
systemctl list-timers resmart-backup.timer
journalctl -u resmart-backup.service -n 50
```

Alternativa cron (equivalente, senza systemd):

```cron
17 */6 * * * root cd /opt/resmart && . /etc/resmart/backup.env && /usr/bin/node apps/api/scripts/pg-backup.mjs --prune 14 && /usr/bin/node apps/api/scripts/pg-restore.mjs --latest /var/backups/resmart --verify-only >> /var/log/resmart-backup.log 2>&1
```

Con Docker Compose (solo il servizio `db` è containerizzato oggi) il backup va eseguito dall'host o da
un job che raggiunge `db:5432`; montare `/var/backups/resmart` su un volume **separato** dal volume
`dbdata`, perché un backup sullo stesso disco non copre la perdita del disco.

## 4. Procedura di restore (drill o incidente)

1. **Scegliere il backup** e verificarne l'integrità *prima* di toccare il target:
   `node apps/api/scripts/pg-restore.mjs --dir <backup> --verify-only` (con
   `BACKUP_ENCRYPTION_KEY` se cifrato). Un checksum errato interrompe qui.
2. **Provisionare PostgreSQL vuoto** della stessa versione maggiore del backup (il tool rifiuta un
   server più vecchio). Per un drill il database vuoto si crea con
   `node apps/api/scripts/pg-create-db.mjs --url "$ADMIN_URL" --name resmart_drill` (rifiuta un nome
   già esistente: il drill non è mai distruttivo).
3. **Creare il ruolo applicativo** dal secret store — non è nel backup:
   `CREATE ROLE resmart_app LOGIN PASSWORD '<dal secret store>';`
   Se manca, il restore si ferma con un messaggio esplicito prima di applicare le migrazioni.
4. **Eseguire il restore** con `--url` che punta al nuovo database (superuser/owner). Il tool:
   - rifiuta un target non vuoto senza `--force`;
   - applica le migrazioni del repository nell'ordine del journal e scrive
     `drizzle.__drizzle_migrations` come farebbe il migratore ufficiale (il DB resta aggiornabile);
   - confronta l'**impronta dello schema** con quella registrata: un backup di una revisione
     precedente non viene caricato su uno schema diverso (va prima aggiornato);
   - carica le tabelle in ordine di dipendenza, **con le foreign key attive**, in un'unica
     transazione; un errore annulla tutto;
   - ripristina le sequence di identità (`setval` sul massimo) e verifica i conteggi del manifest.
5. **Verifica post-restore** (minimo):
   ```bash
   psql "$NEW_URL" -c "select count(*) from reservations;"
   psql "$NEW_URL" -c "select id from audit_log order by id desc limit 3;"
   ```
   Poi un login reale sul nuovo ambiente e controllo di una prenotazione, un folio e la data aziendale.
6. **Cutover**: fermare l'API, ripetere il restore dal backup più recente (o accettare l'RPO), avviare
   l'API, verificare `/me` e i flussi core, riabilitare gli scheduler. Documentare nel registro incidenti
   ora, RPO effettivo (età del backup usato) e RTO misurato.

**Drill periodico (mensile, obbligatorio):** eseguire i punti 1–5 su un database scratch, misurare il
tempo e annotare l'esito. Il drill è l'unica prova che il backup è restaurabile, non solo integro.

## 5. Evidenza di verifica (eseguita)

`apps/api/test/integration/backup-restore.spec.ts` — 4 test, PostgreSQL embedded reale:

| Test | Esito | Cosa prova |
|---|---|---|
| backup di tutte le tabelle in un'unica snapshot e manifest firmato | PASS | 15 tabelle popolate (23 righe), SHA-256 per file, impronta schema, integrità manifest |
| verifica + rilevamento file manomesso | PASS | `--verify-only` OK; un byte aggiunto a `reservations.jsonl` ⇒ `checksum mismatch` |
| cifratura AES-256-GCM e chiave obbligatoria | PASS | file `.enc`; verifica senza chiave rifiutata; con chiave OK |
| restore su DB vuoto e confronto riga per riga | PASS | conteggi identici su tutte le tabelle, `to_jsonb` identico su 8 tabelle chiave (incl. `folio_movements`, `api_idempotency` con PK composta), journal migrazioni = journal del repository, sequence `audit_log` avanzata (>42), FK attive, RLS fail-closed e isolamento tenant preservati, secondo restore su target pieno rifiutato |

Limiti dell'evidenza: dataset sintetico piccolo (23 righe, elapsed ~0,4 s nel test); **non** misura
RTO su volumi reali e **non** copre perdita del disco/host, corruzione del backup off-site, né il
ripristino degli scheduler. Questi punti restano per X.3 (calibrazione NFR) e per la validazione
operativa su infrastruttura reale.

## 6. Retention e conservazione

- Default: 14 giorni locali, prune a ogni backup (`BACKUP_RETENTION_DAYS`).
- Copia off-site obbligatoria prima del go-live: il backup locale sullo stesso host non protegge da
  perdita dell'host. Da definire in X.3/ARCH-02 (provider UE, DEC-07) — **non automatizzato oggi**.
- I backup contengono PII degli ospiti: cifratura consigliata (`BACKUP_ENCRYPTION_KEY`), accesso
  ristretto, distruzione sicura alla scadenza. La passphrase va nel secret manager; se si perde, i
  backup sono irrecuperabili (per scelta, non per difetto).

## 7. Guasti e reazioni

| Sintomo | Causa probabile | Azione |
|---|---|---|
| `backup failed: connection` | DB irraggiungibile o URL/credenziale errata | verificare `DATABASE_URL`, stato `db`; nessun backup creato (exit ≠ 0) |
| `output directory is not empty` | nome directory riusato | usare un timestamp nuovo; non sovrascrivere |
| `checksum mismatch` | file troncato/manomesso | scartare il backup, usarne uno precedente, indagare storage |
| `encrypted: key is required` | passphrase assente | recuperare la chiave dal secret manager |
| `role resmart_app does not exist` | cluster nuovo | creare il ruolo dal secret store, ripetere |
| `schema fingerprint mismatch` | backup di revisione precedente | aggiornare il backup con la pipeline di upgrade, non forzare |
| unità `resmart-backup` failed | backup o verifica fallita | `journalctl -u resmart-backup`; correggere prima del backup successivo |

## 8. Gap dichiarati (non coperti)

1. **PITR/WAL non implementato**: RPO reale = intervallo del timer (6 h default), superiore al
   target proposto NFR-08 (15 min). Opzioni per X.3: backup logici ogni 15 min (se il volume lo
   consente) oppure archiviazione WAL + base backup. Decisione infrastrutturale, non presa.
2. **RTO non misurato su volumi reali**; il test misura la correttezza del round-trip, non la durata.
3. **Copia off-site e cifratura della chiave** non automatizzate.
4. **Ruoli del cluster** (inclusi privilegi di `resmart_app`) non sono nel backup: vanno ricreati da
   una fonte versionata (oggi: runbook + secret store).
5. Backup dell'intera tabella in memoria durante il restore (batch di insert da 500 righe, ma il file
   viene letto intero): adatto a proprietà piccole; da rivalutare oltre ~1 GB di dati.
6. **Nessuna prova su produzione**: non esistono ambienti reali e le credenziali non sono disponibili.
