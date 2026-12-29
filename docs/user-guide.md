# Manuale utente — RESMART PMS

**Perimetro:** funzioni effettivamente disponibili nel checkout canonico `apps/web` + API, verificate dai test E2E del 2026-12-12 (33 scenari) e di integrazione (45 file). Non descrive moduli pianificati ma non implementati; le assenze rilevanti sono elencate in fondo.

Il PMS è una console web per il personale della struttura (`/`), più due superfici pubbliche: il booking engine (`/book/<slug>`) e il portale ospite (`/stay/<token>`).

## 1. Accesso e ruoli

- Login con email e password su `/`. La sessione è un cookie httpOnly di 8 ore; **Esci** la chiude.
- I ruoli sono un modello configurabile e **ogni azione è verificata dal server** (spec §2.2). Ruoli iniziali: `admin`, `duty_manager`, `reception`, `housekeeping`, `accounting`.
- La barra di navigazione è filtrata per ruolo: `GET /me` espone i permessi del ruolo e il menu mostra solo le aree consentite (UX-01). Un URL diretto su un'area non consentita resta protetto dal server, che risponde 403 senza restituire dati.

Permessi per area (estratto di `apps/api/src/auth/permissions.ts`):

| Area | admin | duty_manager | reception | housekeeping | accounting |
|---|---|---|---|---|---|
| Camere: creare | ✓ | ✓ | – | – | – |
| Camere: stato pulizia | ✓ | – | – | ✓ | – |
| Camere: stato tecnico | ✓ | ✓ | – | – | – |
| Prenotazioni: creare/modificare stato | ✓ | ✓ | ✓ | – | sola lettura |
| Soggiorni: check-in/out | ✓ | ✓ | ✓ | sola lettura | – |
| Planning: bloccare inventario | ✓ | ✓ | sola lettura | sola lettura | – |
| Tariffe: creare/preventivare | ✓ | ✓ | solo preventivo | – | – |
| Cassa: aprire/postare | ✓ | ✓ | ✓ | – | ✓ |
| Cassa: chiudere folio | ✓ | ✓ | – | – | ✓ |
| Chiusura giornata | ✓ | ✓ | sola lettura | sola lettura | ✓ |
| Ospiti: anonimizzare | ✓ | ✓ | – | – | – |
| Integrazioni: gestire chiavi/webhook | ✓ | ✓ | – | – | sola lettura |
| AI, messaggi, richieste ospite | ✓ | ✓ | ✓ | – | – |

La tabella completa è nel file citato; modificarla è un cambio di configurazione applicativa, non di UI.

## 1.1 Utenti della struttura (`/users`)

- Solo l'amministratore crea gli account (nome, email, ruolo, password iniziale di almeno 8 caratteri): la password viene salvata come hash bcrypt e non è più leggibile da UI o API. Il direttore può consultare l'elenco, non creare account.
- **Disattivare un account**: pulsante *Disattiva* sulla riga. L account non può accedere (messaggio esplicito "Account disattivato") e le sessioni già aperte smettono di funzionare subito; lo storico resta nell audit. *Riattiva* riapre l accesso, ma la persona deve effettuare un nuovo login: i token precedenti restano revocati. Il proprio account non ha il pulsante (nessuno può chiudersi fuori da solo).
- **Invitare un collega**: nel riquadro *Invita un collega* si indicano nome, email e ruolo. La persona riceve un link personale (valido 7 giorni, una sola volta) e sceglie da sé la password: nessuno deve conoscere la password di un altro. La pagina elenca gli inviti con lo stato (in attesa, accettato, annullato, scaduto) e permette di **annullare** un invito ancora aperto. Un nuovo invito per la stessa email sostituisce quello precedente. In ambiente sandbox l email è registrata ma non consegnata: il link compare anche dopo la creazione, da consegnare a mano.
- **MFA (codice a due passi)**: si attiva da *Sicurezza* (`/security`) con un autenticatore TOTP; all accesso, dopo la password, viene chiesto il codice. Vedi la sezione dedicata alla sicurezza.
- **Revocare le sessioni di un collega**: pulsante *Revoca sessioni* sulla riga (solo amministratore). Chiude subito tutte le sessioni aperte di quella persona **senza disattivare l account**: la persona accede di nuovo con le proprie credenziali e l esito compare in pagina ("Sessioni revocate: N"). L account disattivato non ha il pulsante. Per revocare **una sola** sessione scelta: pulsante *Sessioni* sulla riga (o link diretto `/users/<id>/sessions`), che apre l elenco delle sessioni dell account (inizio, scadenza, stato Attiva/Revocata/Scaduta) con il pulsante *Revoca sessione* sulle attive. La conferma in pagina dice "Sessione revocata" e le altre sessioni della persona restano valide; una sessione gia chiusa viene rifiutata con "La sessione scelta era gia chiusa".

## 2. Avvio struttura (`/onboarding`)

Checklist non bloccante: struttura configurata, camere censite, tariffe attive, canale di distribuzione. Indica quanti passi sono completati e collega alle pagine. Il canale reale resta da attivare (contratto SiteMinder), quindi il passo resta aperto.

## 2.1 Migrazione da un PMS legacy (`/migration`)

Solo per amministratori. Si incolla l’esportazione del vecchio gestionale (formato `resmart.legacy-export/1`, vedi `docs/legacy-migration.md`) e si lancia l’**analisi**: nessuna camera, ospite o prenotazione viene scritta. L’analisi elenca le differenze bloccanti (riferimenti mancanti, notti senza dettaglio prezzo, sovrapposizioni con vendite già in casa, saldi dichiarati che non quadrano) e la riconciliazione tra crediti e incassi dichiarati e le righe esportate. Il pulsante **Approva cutover** compare solo per le analisi senza differenze bloccanti, richiede una nota (finestra e responsabile) e resta a log.

Dopo l’approvazione compare **Applica import**: si incolla di nuovo la stessa esportazione approvata (deve essere identica byte per byte, altrimenti l’applicazione è rifiutata con «sha256 diverso»), si scrive la nota di applicazione e si conferma. L’applicazione scrive in un’unica transazione camere (riusando quelle con lo stesso nome), ospiti (riusando quelli con la stessa email), prenotazioni con il prezzo notte per notte, soggiorni per le prenotazioni ancora vive o chiuse e una cassa aperta con il saldo iniziale dichiarato; al termine la scheda mostra i conteggi di ciò che è stato creato e riusato. Una stessa analisi non può essere applicata due volte e non è più riapprovabile. Resta bloccata solo la prova sul file reale del vecchio gestionale e la finestra notturna autorizzata (X.4c).

## 3. Camere (`/rooms`)

- **Nuova camera**: nome, capienza, tariffa base.
- Due assi di stato indipendenti: **pulizia** (sporca → in pulizia → pulita → ispezionata) e **tecnica** (disponibile / fuori servizio / fuori inventario). Le transizioni non valide sono rifiutate dal dominio e l'errore è mostrato.

## 4. Prenotazioni (`/reservations`)

- **Nuova prenotazione**: camera, date, ospite, email (facoltativa); il totale venduto è calcolato dallo snapshot notte per notte.
- Stati: provvisoria, confermata, annullata, no-show, completata. L'occupazione dell'inventario dipende dallo stato; due richieste concorrenti sull'ultima unità non vengono entrambe confermate (QA-01).
- Dalla conferma si apre il soggiorno in `/stays`.

## 5. Planning (`/planning`)

- Griglia camere × date con prenotazioni e blocchi.
- **Blocca inventario**: intervallo + motivo; il blocco toglie vendibilità. Il rilascio è tracciato.
- **Distribuisci (ARI)**: invia disponibilità e prezzo per camera/notte all'adapter canale. In assenza di credenziali resta l'adapter **sandbox**: l'invio è registrato ma non raggiunge un OTA reale.

## 6. Front office e soggiorni (`/stays`)

- **Apri soggiorno** da una prenotazione confermata; poi **check-in** e **check-out**. Il check-out genera l'attività di pulizia.
- **Richieste ospiti**: arrivi dal portale (orario di arrivo, richieste pre-soggiorno) si gestiscono da qui, con risoluzione esplicita.
- La cassa del soggiorno si apre da `/cashiering` selezionando il soggiorno ("Apri cassa").

## 7. Cassa (`/cashiering`)

- Movimenti append-only: addebiti (notti dallo snapshot) e incassi. Nessun movimento si modifica o cancella.
- Il folio si chiude **solo a saldo zero** (`FOLIO_NOT_BALANCED`).
- Metodi di pagamento e incassi sono registrati a mano o tramite provider sandbox; nessun documento fiscale viene emesso (DEC-06).

## 8. Chiusura giornata (`/close`)

- Posta le notti soggiornate, riconcilia e **avanza la data aziendale una sola volta**; se interrotta è riprendibile senza duplicare addebiti (QA-10).
- Dopo la chiusura la pagina mostra la data corrente e l'ultima chiusura registrata.
- È un'operazione finanziaria: permessa ad admin, duty manager e accounting.

## 9. Tariffe (`/rates`)

- **Nuovo piano**: nome, periodo, camera o struttura, priorità, minimo/massimo, giorni della settimana.
- **Preventivo notte per notte** per verificare il prezzo applicato prima di vendere.
- **Ritiro** (disattivazione) del piano. Le prenotazioni già confermate mantengono lo snapshot acquisito.
- **Piano derivato**: scegli piano base, tipo (percentuale con segno o importo fisso per notte), valore,
  arrotondamento e priorità. Il prezzo viene ricalcolato dal preventivo a ogni notte e non memorizzato. Un piano
  base con derivati attivi non si può ritirare (`RATE_PLAN_IN_USE`): disattiva prima i derivati. Una base ritirata o
  inesistente fa fallire il preventivo con `RATE_DERIVATION_MISSING`, un ciclo con `RATE_DERIVATION_CYCLE`.

### 9.1 Calendario prezzi e restrizioni in blocco (`/calendar`)

- **Anteprima**: scegli camera o struttura, intervallo, tipo di modifica (prezzo assoluto, variazione
  percentuale, rimozione del prezzo esplicito, aggiunta/rimozione restrizioni) e premi *Anteprima*.
  La pagina mostra notte per notte il prezzo attuale, quello proposto, la differenza e l'esito previsto
  (crea/aggiorna/rimuove/invariato/saltato), più il totale della variazione.
- **Applica** richiede un motivo e usa il token dell'anteprima: se il calendario cambia nel frattempo
  l'operazione viene rifiutata (`PREVIEW_STALE`) e va ricaricato il confronto, così non si scrive mai un
  risultato diverso da quello visto.
- **Precedenza del prezzo esplicito**: camera (calendario) > struttura (calendario) > piano tariffario
  camera > piano struttura > tariffa base della camera. Rimuovere il prezzo esplicito riporta la notte al
  piano. La variazione percentuale è ammessa solo su una camera: sulla struttura serve un prezzo assoluto.
- **Limiti dichiarati**: intervallo massimo 92 giorni; il batch aggiorna solo le regole interne del PMS e
  **non** dichiara sincronizzato alcun canale esterno (l'invio ARI è un'operazione separata, T2.2).

## 10. Housekeeping e manutenzione (`/housekeeping`)

- Coda attività: creazione manuale, presa in carico, completamento. Le attività di pulizia nascono dal check-out.
- **Guasti e manutenzione**: ticket con priorità 1–3, ciclo aperto → in corso → risolto; la risoluzione richiede un esito.

## 11. Ospiti (`/guests`)

- Anagrafica con creazione profilo e **consenso registrato come evidenza** (fonte + data).
- **Anonimizzazione GDPR**: cancella i dati identificativi conservando lo storico di prenotazioni e conti. Operazione riservata ad admin/duty manager e tracciata.

## 12. Messaggi e portale ospite (`/messages`, `/stay/<token>`)

- `/messages` elenca le conversazioni per prenotazione; il messaggio staff→ospite è registrato e visibile nel portale. Il link al portale usa il token della prenotazione.
- Il portale ospite (nessun login: il token è la credenziale) permette di dichiarare l'orario di arrivo, inviare richieste e leggere i messaggi. Token non valido = 404.
- Nella sezione «Servizi extra» il portale elenca le offerte attive del catalogo `/upsells` con prezzo incrementale e descrizione: durante il soggiorno l'ospite può aggiungerne una al conto della camera (un solo addebito per offerta, visibile nel giornale di `/cashiering`); prima del check-in compare «Disponibile dal check-in». Il pagamento resta in reception e non ci sono addebiti online.

## 13. Gruppi e allotment (`/groups`)

- **Nuovo contratto di gruppo**: nome, date, camere bloccate, cutoff.
- **Pickup**: converte una camera del blocco in prenotazione senza doppio consumo; **rilascio** restituisce l'inventario residuo. Ogni passaggio è tracciato.

## 14. Revenue assistito (`/revenue`)

- Suggerimenti di prezzo deterministici e spiegati (occupazione, pickup) con floor/ceiling.
- **Permanenza minima consigliata** per camera e notte: 3 notti sulle notti vendute (95% e oltre), 2 da 85%, 1 notte su una notte vuota senza pickup. Ogni riga riporta il minimo in vigore, il minimo proposto e la motivazione; rigenerando, un consiglio non piu giustificato viene rimosso.
- **Nessun pulsante applica prezzi o restrizioni**: le raccomandazioni si possono solo leggere o archiviare (autonomia A1). Prezzi e restrizioni si cambiano a mano in `/rates` e `/restrictions`.

## 15. Report (`/operations`, `/analytics`)

- `/operations`: performance housekeeping (stati, tempo medio, assegnatari), forecast con prenotato e stimato **separati**, segmenti da legami reali.
- `/analytics`: occupazione, ADR, RevPAR e ricavo camere dallo snapshot per notte, con dettaglio giornaliero. Denominatori a zero producono N/D, non numeri inventati.
- Export non fiscale per il commercialista (CSV movimenti + PDF di cassa) tramite API `reports`; nessuna fattura elettronica.

## 16. Automazioni (`/automation`)

- Regole deterministiche su eventi (es. prenotazione confermata → crea task), con registro esecuzioni idempotente: una causa produce un solo effetto.
- Le azioni sono limitate a **task operativi**: nessuna spesa, nessun pagamento, nessuna modifica di prezzo.
- **Pausa/kill switch** per tenant; la simulazione non scrive nulla. Il worker periodico (ogni 60 s) elabora da solo gli eventi in attesa che incontrano una regola attiva: non serve più premere un pulsante. «Elabora eventi» resta per forzare subito il giro; un tenant in pausa non scrive e le cause restano in attesa fino alla ripresa.
- **Trigger su data relativa** (FR-23-03): nel form della regola si sceglie «Trigger: Data relativa», la data di riferimento (arrivo o partenza) e i giorni di scarto (negativo = prima, −30…+30). Il worker periodico (ogni 60 s) confronta la data aziendale della struttura con le prenotazioni vive e crea il task nel giorno dovuto; se le date del soggiorno cambiano, l'esecuzione non ancora valida viene annullata con motivo nel registro («esecuzione annullata: data soggiorno cambiata»). Le prenotazioni annullate non generano trigger; un tenant in pausa non produce scritture.

## 17. Integrazioni (`/integrations`)

- **Chiavi API**: creazione con scope (`rooms:read`, `reservations:read`, `reservations:write`, `availability:read`). La chiave completa è mostrata una sola volta; la revoca è immediata.
- **Webhook**: endpoint scelto dall'hotel, eventi selezionati, segreto mostrato una volta e ruotabile, firma HMAC-SHA256. Registro consegne con retry, replay entro 30 giorni e disattivazione.
- **Connettori**: la sezione *Connettori* mostra stato, modalità sandbox/live, ultimo errore e tentativi delle ultime 24 ore per SiteMinder (ARI), Resend (email), OpenAI (AI), Stripe e webhook. Admin e direttore possono mettere in pausa (con motivo) i soli connettori in uscita: la distribuzione ARI viene rifiutata, le email risultano *soppresse* nel registro, l AI usa il riepilogo deterministico. Stripe e webhook si configurano solo da ambiente.
- Il **dispatch** avviene con il pulsante, l'endpoint o il worker periodico (ogni 60 s): nessun invio è automatico fuori da questi percorsi.
- Dettagli e firma in [`docs/api-public.md`](api-public.md).

## 18. Booking engine pubblico (`/book/<slug>`)

- Ricerca per date su disponibilità live, selezione camera, hold con preventivo congelato e prenotazione idempotente (chiave di idempotenza obbligatoria).
- Nessun pagamento online reale: la caparra usa il provider sandbox finché non arrivano le chiavi Stripe.

## 19. Cosa il sistema non fa (dichiarato)

- **Nessun documento fiscale** né fatturazione elettronica: solo documenti non fiscali ed export (DEC-06). Il prodotto non è dichiarato fiscalmente conforme.
- **Nessuna integrazione live**: SiteMinder, Stripe, Resend e OpenAI restano sandbox o dietro flag finché non esistono credenziali; le prove live non sono eseguite.
- **Nessun invio automatico di webhook** senza dispatch; nessun rate limit per chiave API.
- **Upselling e registro email** hanno le pagine `/upsells` e `/emails` (in sola lettura il registro).
- **Alloggiati Web, statistica turistica e imposta di soggiorno** non sono automatizzati: la normativa va validata prima del rilascio (spec §6.3).
- **Un solo browser E2E** (Chromium): Firefox e WebKit non sono configurati.

## Sicurezza dell'account (MFA)

Ogni utente può attivare il secondo fattore da **Sicurezza**: si genera un segreto, lo si aggiunge all'app authenticator (Google Authenticator, 1Password, Aegis) e si conferma con il codice a 6 cifre. All'attivazione vengono mostrati **8 codici di recupero**: ognuno funziona una volta sola e va conservato fuori dal telefono.

Con la MFA attiva la password da sola non apre più la sessione: serve anche il codice. Per disattivarla occorre la password; un amministratore può azzerare il fattore di un altro account da **Utenti** se il dispositivo è perso, e l'operazione resta nell'audit.

## Canali iCal (anti doppia vendita)

Da **Canali iCal** puoi:

- **Esportare** una camera: ottieni un link `.ics` da incollare nel canale (Airbnb, portali, calendario di un collega). Contiene le notti non vendibili — prenotazioni e blocchi — e va trattato come una password: chi ha il link vede il calendario. Se lo elimini, il link smette di funzionare.
- **Importare** il calendario `.ics` che ti ha dato il canale: le date occupate diventano blocchi sulla camera scelta. La sincronizzazione è manuale (pulsante) o periodica; se a monte un evento sparisce, il blocco viene rilasciato.

Attenzione: iCal trasporta **solo disponibilità, non prezzi**. Per distribuire le tariffe serve il channel manager o il booking engine diretto.

## Prenotazioni in arrivo dai canali (API)

Se un partner (OTA, tour operator, metasearch) deve inviare prenotazioni, si crea una chiave API con scope `reservations:write` da **Integrazioni**. Il partner chiama:

- `POST /v1/channel/reservations` con `source`, `externalRef` (il suo codice prenotazione), camera, date, ospite. Lo stesso `externalRef` inviato due volte restituisce la stessa prenotazione, non una seconda.
- `POST /v1/channel/reservations/cancel` con `source`, `externalRef` e `reason` per annullare senza conoscere il nostro identificativo.

Se le date cambiano, il partner deve annullare e reinviare: un cambio date sotto lo stesso riferimento viene rifiutato apposta, per non riscrivere un prezzo già confermato all'ospite.

## Feed Google Hotel Ads

Da **Google Hotel Ads** si genera un token per proprietà e si ottengono due link: `prices.xml` (disponibilità e prezzi per un soggiorno) e `metadata.xml` (camere). Il prezzo è quello del preventivo interno; quando una camera non è vendibile il feed risponde "no vacancy" invece di inventare un prezzo.

Perché Google lo mostri servono un profilo Hotel Center con l'Hotel ID e un Hotel List Feed con lo stesso ID: senza quello il feed funziona ma resta invisibile.

## Interfaccia, tema e navigazione

- La navigazione è una sidebar a gruppi (Front office, Pricing, Ricavi e ospiti, Sistema) filtrata per ruolo lato server: vedi solo le aree consentite dal tuo ruolo.
- Il pulsante tema nell intestazione alterna chiaro e scuro; la scelta resta in un cookie del browser (`resmart_theme`) e non richiede script inline.
- Le liste e i form usano gli stessi componenti grafici su tutte le pagine; i messaggi di errore dei form compaiono sopra al modulo (`role=alert`), le conferme come banner di stato.
- Su finestre strette la sidebar diventa un pannello a scomparsa; le tabelle larghe scorrono in orizzontale.

