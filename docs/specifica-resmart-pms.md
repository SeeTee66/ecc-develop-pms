# RESMART PMS — Specifiche funzionali di prodotto

**Visione:** Intelligent Hospitality Operating System  
**Versione:** 1.0 — 4 dicembre 2026  
**Stato:** proposta di specifica funzionale di riferimento, da validare prima dell'adozione  
**Destinatari:** Product Owner, analisti funzionali, agenti di sviluppo, UX designer, QA, responsabili delle integrazioni  
**Lingua di riferimento:** italiano; il prodotto deve supportare la localizzazione.

> Documento autonomo di progettazione del prodotto obiettivo. Non descrive né certifica il software esistente. Non sostituisce le specifiche autoritative di un repository, non autorizza modifiche, migrazioni, pubblicazioni o deploy. Le scelte di prodotto e le priorità qui formulate sono proposte da approvare; le decisioni aperte sono elencate nella sezione 11.

## Indice

1. [Missione e perimetro](#1-missione-e-perimetro)
2. [Convenzioni, priorità e attori](#2-convenzioni-priorità-e-attori)
3. [Modello funzionale comune](#3-modello-funzionale-comune)
4. [Catalogo dei 25 moduli](#4-catalogo-dei-25-moduli)
5. [Processi end-to-end](#5-processi-end-to-end)
6. [Requisiti trasversali e invarianti](#6-requisiti-trasversali-e-invarianti)
7. [Contratti funzionali delle integrazioni](#7-contratti-funzionali-delle-integrazioni)
8. [Esperienza utente e Command Center](#8-esperienza-utente-e-command-center)
9. [Collaudo e Definition of Done](#9-collaudo-e-definition-of-done)
10. [Sequenza di realizzazione e strategia make-or-integrate](#10-sequenza-di-realizzazione-e-strategia-make-or-integrate)
11. [Decisioni aperte e vincoli di adozione](#11-decisioni-aperte-e-vincoli-di-adozione)
12. [Mandato operativo per l'agente di sviluppo](#12-mandato-operativo-per-lagente-di-sviluppo)

## 1. Missione e perimetro

RESMART deve consentire alla struttura ricettiva di vendere, gestire, accogliere, erogare servizi, incassare, controllare e ottimizzare da un ambiente digitale integrato. Il valore non deriva dal numero di schermate, ma dalla riduzione delle attività manuali e degli errori, dalla crescita dei ricavi netti e dalla migliore qualità del servizio.

### 1.1 Obiettivi misurabili

| Obiettivo | Indicatori da rilevare (nessun incremento garantito) |
|---|---|
| Incremento dei ricavi | ADR, RevPAR, ricavi diretti, conversione preventivi, ricavi accessori, ricavi netti di distribuzione |
| Efficienza | Tempo per prenotazione/check-in/check-out, tempo per camera pulita, interventi manuali per soggiorno |
| Controllo | Disallineamenti inventario, insoluti, errori di riconciliazione, eccezioni aperte e loro età |
| Esperienza | Tempo di risposta, tempi di attesa, soddisfazione, percentuale di processi digitali completati |
| Adozione | Tempo di onboarding, frequenza di uso per ruolo, tasso di successo delle attività, tempo alla prima prenotazione |
| Automazione | Esecuzioni riuscite, fallimenti, interventi evitati con metodologia documentata, costi e override |

Il sistema deve misurare indicatori con definizioni, periodo, valuta, filtri, origine e qualità dei dati espliciti. Stime, dati parziali e risultati effettivi non devono essere confusi.

### 1.2 Segmenti e modularità

Target: B&B, affittacamere, piccoli hotel, hotel indipendenti, boutique hotel, residence, resort, gruppi alberghieri e property manager. Per ogni organizzazione sono configurabili moduli, proprietà, ruoli, lingua, livello di complessità e politiche operative. I moduli opzionali disabilitati non devono generare menu inutili né rendere impossibili i flussi core. Strutture stagionali e aperte tutto l'anno devono essere supportate.

Il perimetro include gestione commerciale, operativa, finanziaria di soggiorno, relazione ospite, analytics e automazione. Contabilità generale, elaborazione paghe, acquiring, hardware, POS specialistico e servizi di terze parti sono inizialmente integrati, non necessariamente sviluppati ex novo. La conformità specifica di ciascun Paese va validata separatamente.

### 1.3 Principi non negoziabili

- Un'unica fonte logica autorevole per disponibilità, prenotazioni, soggiorni e conti; interfacce e integrazioni non devono inventare stati indipendenti.
- Operatività per eccezioni: il sistema evidenzia cosa richiede attenzione e perché.
- Automazione con regole, limiti, audit e possibilità di intervento umano; AI non necessaria al funzionamento core.
- API e integrazioni sostituibili, assenza di lock-in evitabile, portabilità dei dati autorizzati.
- Mobile-first per ospiti e operatori sul campo; interfacce desktop ottimizzate per reception e direzione.
- Sicurezza, protezione dei dati e integrità contabile progettate dall'inizio.
- Nessun successo simulato in caso di esito incerto di un pagamento, invio fiscale o integrazione.

## 2. Convenzioni, priorità e attori

### 2.1 Convenzioni normative

- **DEVE** = requisito vincolante per la versione che include il modulo.
- **P1** = base commercializzabile; **P2** = evoluzione competitiva; **P3** = differenziazione avanzata. P3 non implica che sicurezza e prerequisiti architetturali possano essere rinviati.
- Gli ID `FR-XX-NN` identificano requisiti funzionali stabili. Gli ID `BR-XX` identificano invarianti; `NFR-XX` requisiti trasversali; `E2E-XX` scenari di accettazione.
- Un requisito assegnato a un provider è soddisfatto soltanto quando il flusso integrato è verificato; l'esistenza di un connettore o di un pulsante non basta.
- I criteri nelle tabelle definiscono risultati osservabili minimi, da espandere in casi positivi, negativi, limiti e concorrenza. I valori quantitativi proposti in questo documento non sono SLA contrattuali.

### 2.2 Attori e responsabilità

| Attore | Operazioni tipiche | Limiti e segregazione |
|---|---|---|
| Titolare / amministratore organizzazione | Configurazione, proprietà, moduli, utenti, report | Accesso esplicito per organizzazione; audit delle modifiche |
| Direttore / duty manager | Decisioni operative, eccezioni, approvazioni | Soglie e perimetro di proprietà assegnati |
| Reception / reservation agent | Preventivi, prenotazioni, soggiorni, conti | Sconti, rimborsi e override secondo permessi |
| Revenue manager | Prezzi, restrizioni, forecast, distribuzione | Limiti tariffari e approvazioni configurabili |
| Sales / event manager | Aziende, opportunità, gruppi, eventi | Accesso ai dati commerciali necessari |
| Housekeeping / supervisore | Attività, stato e ispezioni camere | Niente dati finanziari o documentali non necessari |
| Manutentore / fornitore | Ticket, asset, blocchi tecnici autorizzati | Scope limitato; accesso fornitore revocabile |
| Amministrazione / cassiere | Incassi, documenti, riconciliazioni, crediti | Segregazione rimborsi e chiusure, audit |
| Marketing / guest relations | Segmenti, campagne, comunicazioni | Consensi e finalità; dati minimizzati |
| Ospite / prenotante | Prenotazione, area personale, pagamenti, richieste | Solo dati e azioni riferibili alla propria autorizzazione |
| Servizio / integrazione | Azioni tecniche specifiche | Identità dedicata, scope minimo, credenziali revocabili |
| Assistente AI / automazione | Analisi, proposte e azioni autorizzate | Mai privilegi superiori a quelli concessi; limiti e audit |
| Supporto piattaforma | Diagnostica e assistenza | Accesso eccezionale, temporaneo, giustificato e tracciato |

I ruoli sono modelli configurabili, non autorizzazioni implicite. Ogni azione deve essere controllata sul server per operazione, organizzazione, proprietà, risorsa e, quando applicabile, soglia monetaria.

## 3. Modello funzionale comune

### 3.1 Entità logiche e proprietà del dato

Il modello seguente è funzionale, non uno schema DB prescritto.

| Entità | Dati e relazioni essenziali | Modulo autorevole |
|---|---|---|
| Organizzazione / proprietà | Identità, fuso, valuta, business date, locale, policy, moduli | 01, 25 |
| Tipo camera / unità | Capacità, caratteristiche, stato attivo, piano, gruppo inventario | 01 |
| Inventario per data | Capacità vendibile, impegni, hold, blocchi, limiti controllati | 02 |
| Piano tariffario / restrizioni | Prezzo, derivazione, validità, occupazione, canale, policy | 06 |
| Offerta / preventivo | Versione, prezzi, condizioni, scadenza, hold facoltativo | 02, 10 |
| Prenotazione / segmento | Riferimenti, fonte, arrivo, partenza, occupanti, condizioni, tariffa acquisita | 02 |
| Assegnazione / soggiorno | Unità fisica e intervallo, check-in/out, ospiti effettivi | 03, 04 |
| Profilo ospite / azienda | Contatti, preferenze, riferimenti, consensi, relazioni | 11 |
| Conto / movimento | Addebito, storno, allocazione, valuta, tassa, data contabile | 05 |
| Transazione pagamento | Intento, autorizzazione, cattura, rimborso, esito provider | 05 |
| Documento commerciale | Numerazione, righe, imposte, emittente, esito trasmissione | 05 |
| Gruppo / evento | Contratto, blocco camere, rooming list, sale, risorse | 10 |
| Conversazione / messaggio | Canale, direzione, stato, contesto, lingua, consenso | 14 |
| Ordine / prenotazione servizio | Catalogo, risorsa, quantità, prezzo, stato erogazione | 15, 20 |
| Attività / ticket / asset | Reparto, assegnatario, scadenza, priorità, stato, storico | 17–19 |
| Regola / esecuzione | Versione, trigger, input, azioni, esiti, approvazioni | 23 |
| Suggerimento AI | Fonti, modello, motivazione, confidenza se calibrata, stato | 24 |
| Integrazione / evento esterno | Mapping, identificativi, correlazione, stato, retry | 25 |

Identificativi interni stabili e riferimenti esterni con namespace devono evitare collisioni. La prenotazione commerciale, il soggiorno effettivo e il conto sono oggetti distinti. Un gruppo può comprendere più prenotazioni; una prenotazione può comprendere più unità/segmenti; un soggiorno può generare più conti. Le informazioni economiche concordate devono rimanere ricostruibili anche se listini o anagrafiche cambiano.

### 3.2 Stati minimi e transizioni

| Oggetto | Stati minimi | Regola |
|---|---|---|
| Preventivo | bozza, inviato, accettato, scaduto, rifiutato, revocato | Accettazione della versione valida; disponibilità verificata |
| Hold inventario | attivo, convertito, rilasciato, scaduto | Scadenza esplicita; conversione atomica |
| Prenotazione | provvisoria, confermata, annullata, no-show, completata | Occupazione inventario definita per stato; completamento da soggiorni |
| Soggiorno | atteso, in-house, terminato | Check-in/out con controlli e audit; correzioni autorizzate |
| Camera — pulizia | sporca, in pulizia, pulita, ispezionata | Indipendente da occupazione e manutenzione |
| Camera — tecnica | disponibile, fuori servizio, fuori inventario | Blocco per intervallo con impatto vendibile esplicito |
| Conto | aperto, chiuso, rettificato | Chiusura e correzioni secondo regole finanziarie |
| Pagamento | iniziato, in attesa, autorizzato, catturato, fallito, annullato, rimborsato parzialmente/interamente, contestato, incerto | Transizioni governate dall'esito verificato e dalle capacità provider |
| Attività | aperta, assegnata, in corso, bloccata, completata, annullata | Storico, responsabile e motivo delle eccezioni |
| Automazione | in attesa, in esecuzione, in approvazione, riuscita, parziale, fallita, sospesa, annullata | Retry controllati e riconciliazione degli effetti |

Gli stati elencati non impongono nomi tecnici; sono comportamenti minimi. Non usare un solo campo per stato commerciale, occupazione fisica, pulizia e manutenzione. Ogni transizione non consentita deve essere rifiutata con motivo comprensibile. Per rettifiche e riaperture, conservare eventi originari e autorizzazioni.

### 3.3 Eventi funzionali condivisi

Eventi minimi: prenotazione creata/modificata/confermata/annullata/no-show; hold scaduto; disponibilità o prezzo modificati; assegnazione cambiata; check-in/out completato; camera pronta/bloccata; pagamento riuscito/fallito/incerto; addebito registrato/stornato; conto chiuso; documento emesso/rifiutato; messaggio ricevuto; servizio ordinato/erogato; ticket aperto/risolto; business date chiusa; connettore degradato; automazione fallita. Eventi con identificativo, versione, organizzazione, proprietà, soggetto, timestamp, correlazione e origine; payload minimizzato. Duplicati e fuori ordine devono essere gestiti senza corrompere lo stato.

## 4. Catalogo dei 25 moduli

Ogni modulo espone obiettivo, dipendenze, requisiti numerati, criteri osservabili e comportamento smart. I riferimenti a P1/P2/P3 indicano la tranche proposta del singolo requisito. Le dipendenze sono funzionali, non obbligano a utilizzare microservizi né specifiche tecnologie.

### 4.01 — Configurazione struttura e anagrafiche (Smart PMS)

**Obiettivo:** configurare una struttura senza sviluppo personalizzato. **Dipendenze:** piattaforma 25.

| ID | Priorità | Requisito | Criterio di accettazione |
|---|---|---|---|
| FR-01-01 | P1 | Creare organizzazioni e proprietà con identità legale, indirizzo, contatti, fuso, valuta, lingua, orari e business date. | Le proprietà operano con configurazioni indipendenti e accessi segregati. |
| FR-01-02 | P1 | Configurare tipi camera, unità fisiche, capacità adulti/minori, letti, accessibilità, piani, attributi e foto. | Una ricerca per capacità e attributi restituisce solo unità compatibili. |
| FR-01-03 | P1 | Gestire inventario, unità virtuali/collegate ove abilitate, chiusure stagionali e intervalli di validità. | Le unità collegate non possono essere vendute in combinazioni incompatibili; la chiusura esclude le notti interessate. |
| FR-01-04 | P1 | Definire trattamenti, servizi, pacchetti, supplementi, imposte e policy di cancellazione, garanzia, bambini, animali e soggiorno. | Una nuova offerta applica la versione vigente; offerte confermate mantengono le condizioni acquisite. |
| FR-01-05 | P1 | Gestire causali, metodi di pagamento, reparti, numerazioni documentali e parametri operativi. | Le configurazioni sono validate, versionate e modificabili solo con permesso. |
| FR-01-06 | P1 | Consentire importazione anagrafiche con anteprima, mapping, validazione, deduplicazione e report errori. | L'importazione non crea duplicati su riesecuzione con gli stessi identificativi e non modifica righe non confermate. |
| FR-01-07 | P2 | Offrire template per tipologia di struttura, wizard di apertura, checklist configurazione e verifica prima della vendita. | Una struttura incompleta viene segnalata prima della pubblicazione; il wizard è riprendibile. |
| FR-01-08 | P2 | Supportare campi personalizzati tipizzati, con scope, visibilità, obbligatorietà e ricerca. | Un campo riservato non è esposto a utenti o API non autorizzati. |

**Smart:** validazione preventiva della configurazione, suggerimenti contestuali e rilevamento dati mancanti. Nessuna modifica automatica di parametri fiscali o legali senza approvazione.

### 4.02 — Reservation Management

**Obiettivo:** ciclo completo della prenotazione, con inventario coerente fra tutti i canali. **Dipendenze:** 01, 06, 11, 25; 05 per pagamenti.

| ID | Priorità | Requisito | Criterio di accettazione |
|---|---|---|---|
| FR-02-01 | P1 | Cercare disponibilità per date, occupazione, tipologia, prezzo, attributi e vincoli; restituire prezzi totali e condizioni. | Una ricerca esclude combinazioni non vendibili e indica il motivo delle restrizioni. |
| FR-02-02 | P1 | Creare prenotazioni singole, multi-camera e multi-segmento, con ospiti distinti dal prenotante, fonte, note e prezzi giornalieri. | Un'unica conferma crea tutti i segmenti richiesti oppure nessuno se uno è indisponibile. |
| FR-02-03 | P1 | Gestire preventivi, opzioni e hold temporanei con scadenza, accettazione e conversione. | Alla scadenza si libera l'inventario; una doppia accettazione non genera due prenotazioni. |
| FR-02-04 | P1 | Modificare date, occupazione, tipologia, tariffa e condizioni con confronto economico prima/dopo. | La modifica verifica la nuova disponibilità e mantiene lo stato precedente se fallisce. |
| FR-02-05 | P1 | Annullare parzialmente o totalmente; applicare policy, penali, no-show e rilascio inventario. | L'annullamento libera solo le notti interessate e non duplica le penali. |
| FR-02-06 | P1 | Acquisire prenotazioni OTA, dirette e manuali con riferimento esterno, storico e provenienza. | La ricezione ripetuta dello stesso riferimento non duplica impegni o conti. |
| FR-02-07 | P1 | Gestire limiti di overbooking espliciti, autorizzati per tipo/data, con avvisi e motivazione dell'override. | Senza autorizzazione, due richieste concorrenti per l'ultima unità non sono entrambe confermate. |
| FR-02-08 | P2 | Gestire liste di attesa, richieste alternative, prenotazioni ricorrenti e allotment con release e pickup. | Al rilascio si genera una proposta senza confermare automaticamente oltre i limiti. |
| FR-02-09 | P1 | Ricercare, filtrare, esportare e consultare timeline delle prenotazioni secondo permessi. | Ogni modifica critica mostra autore, data, valori precedenti e nuovi. |
| FR-02-10 | P3 | Estrarre richieste da email/chat e predisporre preventivi o prenotazioni in bozza. | Dati ambigui e conflitti sono evidenziati; non si conferma senza disponibilità, policy e autorizzazione. |

**Smart:** alternative di date/camere con prezzi e disponibilità reali, rilevamento duplicati, gestione proattiva di cancellazioni e mancati pagamenti.

### 4.03 — Planning interattivo

**Obiettivo:** visualizzare e gestire impegni e assegnazioni fisiche. **Dipendenze:** 01, 02, 04, 17, 18.

| ID | Priorità | Requisito | Criterio di accettazione |
|---|---|---|---|
| FR-03-01 | P1 | Planning per camera e tipologia con viste giorno/settimana/mese, filtri, legenda e ricerca. | Sono distinguibili prenotazioni, hold, blocchi, soggiorni e disponibilità senza dipendere solo dal colore. |
| FR-03-02 | P1 | Assegnare o riassegnare unità tramite drag & drop o azione accessibile equivalente. | La simulazione mostra incompatibilità e impatti prima della conferma. |
| FR-03-03 | P1 | Gestire assegnazioni multiple e cambi camera durante il soggiorno con intervalli e attività correlate. | Nessuna sovrapposizione fisica; timeline e conto del soggiorno rimangono coerenti. |
| FR-03-04 | P1 | Supportare prenotazioni non assegnate, preferenze, unità bloccate e arrivi anticipati. | La vista separa disponibilità vendibile da disponibilità immediata per check-in. |
| FR-03-05 | P1 | Aggiornare le viste tra operatori con controllo della concorrenza. | Una modifica su versione obsoleta è rifiutata o richiede ricarica, senza perdita di dati. |
| FR-03-06 | P1 | Aprire schede contestuali, modificare prenotazioni, creare blocchi o attività secondo ruolo. | L'azione dal planning usa le stesse regole del modulo autorevole. |
| FR-03-07 | P2 | Suggerire assegnazioni compatibili considerando preferenze, durata, pulizia, accessibilità e frammentazione. | Il sistema mostra motivazione e alternative, senza violare capacità o blocchi. |
| FR-03-08 | P3 | Ottimizzare assegnazioni in batch con vincoli, simulazione, lock manuali e ripristino ove possibile. | Nessuna assegnazione bloccata viene alterata; il piano deve essere riconvalidato al momento dell'applicazione. |

**Smart:** minimizzare notti invendibili e spostamenti non necessari senza compromettere preferenze o contratti.

### 4.04 — Front Office

**Obiettivo:** gestire la presenza reale degli ospiti e le eccezioni operative. **Dipendenze:** 02, 03, 05, 11, 17, 25.

| ID | Priorità | Requisito | Criterio di accettazione |
|---|---|---|---|
| FR-04-01 | P1 | Dashboard arrivi, partenze, in-house, attesi, no-show, arrivi anticipati e partenze tardive. | I conteggi derivano dalla business date e dagli stati effettivi. |
| FR-04-02 | P1 | Check-in guidato con identità, occupanti, policy, camera pronta, garanzie e dati obbligatori. | I prerequisiti mancanti sono indicati; solo override ammessi con motivo e audit. |
| FR-04-03 | P1 | Registrare accompagnatori e variazioni degli occupanti, con acquisizione documentale minimizzata. | È possibile rettificare un errore senza perdere la traccia delle trasmissioni già effettuate. |
| FR-04-04 | P1 | Gestire prolungamento, partenza anticipata, cambio camera, walk-in e soggiorni a cavallo di chiusure. | L'estensione rispetta inventario e prezzi; la partenza anticipata aggiorna disponibilità e conto. |
| FR-04-05 | P1 | Eseguire check-out con verifica addebiti, saldo, documento e crediti autorizzati. | Un conto non riconciliato blocca o richiede approvazione secondo policy; la camera diventa da pulire. |
| FR-04-06 | P1 | Gestire chiusura giornaliera con controlli no-show, addebiti notturni, movimenti, errori e avanzamento business date. | Rieseguire una chiusura interrotta non duplica pernottamenti; data avanzata solo dopo i controlli previsti. |
| FR-04-07 | P1 | Consentire correzioni eccezionali di check-in/out autorizzate con effetti su conti e pulizia. | La correzione non cancella lo storico e produce gli adeguamenti necessari. |
| FR-04-08 | P2 | Supportare pre-check-in, acquisizione assistita dei dati e check-in/out digitale o kiosk integrato. | I dati estratti sono verificabili; il completamento digitale non aggira le verifiche di sicurezza. |
| FR-04-09 | P2 | Inviare liste e passaggi consegne filtrati per ruolo e priorità. | Il cambio turno mostra eccezioni non risolte e responsabilità assegnate. |

**Smart:** checklist dinamiche per caso, segnalazione anticipata di camere non pronte e documenti/garanzie mancanti.

### 4.05 — Cashiering, pagamenti, fiscalità di soggiorno

**Obiettivo:** affidabilità economica dal preventivo al saldo. **Dipendenze:** 01, 02, 04, 20, 25.

| ID | Priorità | Requisito | Criterio di accettazione |
|---|---|---|---|
| FR-05-01 | P1 | Gestire folio multipli, addebiti camera/servizi/tasse, storni, sconti e instradamento per pagante. | La somma dei movimenti e delle allocazioni corrisponde al saldo; nessun movimento sparisce. |
| FR-05-02 | P1 | Supportare caparre, anticipi, depositi, preautorizzazioni, catture, pagamenti parziali e metodi multipli. | Gli importi autorizzati non sono contabilizzati come incassati prima della cattura verificata. |
| FR-05-03 | P1 | Gestire pagamenti online e in presenza tramite provider; link di pagamento e riferimenti tokenizzati. | Un timeout non genera un secondo addebito; l'esito incerto viene riconciliato. |
| FR-05-04 | P1 | Gestire rimborsi totali/parziali, annullamenti, contestazioni e chargeback con permessi e motivi. | Il rimborso eccedente il catturato disponibile è rifiutato; lo storico resta immutato. |
| FR-05-05 | P1 | Dividere, unire o trasferire addebiti non definitivi fra conti e gestire fatturazione ad aziende o agenzie. | Le operazioni mantengono quadratura e non alterano documenti fiscali definitivi. |
| FR-05-06 | P1 | Emettere documenti fiscali e commerciali tramite motore/connettore localizzato, con numerazione, imponibile, imposta e causali. | Non risultano due documenti definitivi con stessa numerazione nel medesimo ambito; esiti rifiutati sono evidenziati. |
| FR-05-07 | P1 | Gestire rettifiche documentali, note di credito, esenzioni e imposta di soggiorno parametrica con validità temporale. | La rettifica mantiene legame con il documento originario; la tassa è calcolata per regole applicabili alla data. |
| FR-05-08 | P1 | Eseguire chiusura cassa, fondo, conteggio, quadratura, differenze e approvazione. | Una differenza non viene occultata da un movimento automatico non autorizzato. |
| FR-05-09 | P1 | Riconciliare PSP, conti bancari importati e registrazioni PMS, includendo commissioni e regolamenti OTA. | Un pagamento non abbinato resta in coda, con evidenze e possibilità di correzione autorizzata. |
| FR-05-10 | P2 | Gestire crediti, scadenze, aging, limiti di fido, solleciti e trasferimento alla contabilità generale. | Un conto trasferito a credito non è classificato come incasso; esportazioni quadrano con il sottosistema PMS. |
| FR-05-11 | P2 | Rilevare duplicati, anomalie di importo, insoluti e depositi non utilizzati. | L'anomalia mostra fonti e percorso di risoluzione senza effettuare rimborsi autonomi non autorizzati. |

**Smart:** gestione preventiva di garanzie e insoluti, riconciliazione assistita, spiegazione delle discrepanze. Nessuna memorizzazione di CVV o dati carta completi nel PMS; esecuzione dei pagamenti affidata a provider compatibili.

### 4.06 — Rate Management

**Obiettivo:** tariffazione deterministica, flessibile e distribuibile. **Dipendenze:** 01, 02, 25.

| ID | Priorità | Requisito | Criterio di accettazione |
|---|---|---|---|
| FR-06-01 | P1 | Configurare piani tariffari per proprietà, tipo camera, periodo, giorno settimana, occupazione e trattamento. | Il calcolo per le stesse condizioni e versione produce lo stesso risultato. |
| FR-06-02 | P1 | Supportare tariffe base e derivate con differenze fisse/percentuali, arrotondamenti e min/max. | Dipendenze circolari e prezzi non ammessi vengono rifiutati. |
| FR-06-03 | P1 | Applicare stop-sell, minimum/maximum stay, CTA/CTD, anticipo minimo/massimo e restrizioni canale. | L'offerta non disponibile è esclusa con motivo verificabile. |
| FR-06-04 | P1 | Gestire supplementi, sconti, promozioni, età, occupazione, pacchetti e imposte incluse/escluse. | Il totale esposto al cliente coincide con il dettaglio acquisito e le regole applicabili. |
| FR-06-05 | P1 | Definire precedenza esplicita di regole sovrapposte, cumulabilità e condizioni tariffarie. | Un conflitto irrisolto impedisce la pubblicazione; il dettaglio spiega la regola prevalente. |
| FR-06-06 | P1 | Modificare prezzi/restrizioni in calendario e in batch con anteprima, confronto e audit. | Il batch indica esiti per intervallo/tipo/canale, senza dichiarare aggiornati canali non sincronizzati. |
| FR-06-07 | P2 | Gestire tariffe corporate, private, per segmento, allotment e condizioni contrattuali. | Solo clienti autorizzati accedono alla tariffa privata. |
| FR-06-08 | P2 | Simulare impatti e propagazione delle derivazioni prima della pubblicazione. | Il sistema mostra le variazioni risultanti e le violazioni dei limiti. |

**Smart:** variazioni massive controllate, coerenza dei prezzi derivati e spiegazione del calcolo fino alla singola notte.

### 4.07 — Revenue Management System (Smart Revenue)

**Obiettivo:** massimizzare il risultato economico tenendo conto di domanda, capacità, costi e rischio. **Dipendenze:** 02, 06, 08, 22, 25.

| ID | Priorità | Requisito | Criterio di accettazione |
|---|---|---|---|
| FR-07-01 | P2 | Mostrare booking pace, pickup, lead time, cancellazioni, occupazione prevista e segmenti per data soggiorno. | I confronti usano snapshot e periodi omogenei, con origine dei dati dichiarata. |
| FR-07-02 | P2 | Acquisire eventi, prezzi competitor e segnali di mercato da fonti autorizzate, con data e qualità. | Segnali assenti o obsoleti vengono segnalati; non si inventano dati competitor. |
| FR-07-03 | P2 | Produrre forecast della domanda e dell'occupazione con range, orizzonte e data di aggiornamento. | I valori stimati sono distinti dai prenotati; errori previsionali misurati sui consuntivi. |
| FR-07-04 | P2 | Suggerire prezzo e restrizioni con motivazioni, vincoli e ricavo netto stimato. | Le proposte non superano floor/ceiling, vincoli contrattuali o limiti impostati. |
| FR-07-05 | P2 | Consentire approvazione singola/batch, simulazione, esclusioni, lock manuali e storico. | Una proposta scaduta deve essere rivalutata prima dell'applicazione. |
| FR-07-06 | P3 | Applicare strategie automatiche entro budget di variazione, range, frequenza e date autorizzate. | Il kill switch ferma nuove pubblicazioni; ogni variazione ha una regola e un audit. |
| FR-07-07 | P2 | Integrare RMS esterno con mapping, titolarità delle tariffe e gestione conflitti. | Un solo sistema è titolare della pubblicazione per uno scope; conflitti non provocano oscillazioni. |
| FR-07-08 | P3 | Valutare il risultato delle strategie rispetto a baseline e costi di distribuzione. | Le correlazioni non sono presentate come causalità certa; metodologia e periodo sono visibili. |

**Smart:** forecast e pricing spiegabili, fallback su regole deterministiche in assenza di dati affidabili. Escludere attributi sensibili dell'ospite e criteri discriminatori dalla personalizzazione tariffaria.

### 4.08 — Channel Manager

**Obiettivo:** vendere inventario condiviso su canali diversi con rischio distributivo controllato. **Dipendenze:** 01, 02, 06, 25.

| ID | Priorità | Requisito | Criterio di accettazione |
|---|---|---|---|
| FR-08-01 | P1 | Configurare connettori OTA/aggregatori, credenziali, mapping proprietà/tipologie/piani e capacità. | Mapping incompleto o ambiguo impedisce l'attivazione. |
| FR-08-02 | P1 | Distribuire ARI (availability, rates, inventory) e restrizioni supportate, con stato per canale. | Il PMS distingue valori desiderati, inviati e confermati dal provider. |
| FR-08-03 | P1 | Importare creazioni, modifiche e cancellazioni, commissioni, riferimenti e condizioni dei canali. | Eventi duplicati o tardivi non ripristinano uno stato più vecchio. |
| FR-08-04 | P1 | Gestire errori di mapping, prenotazioni non acquisibili, rate limit, retry e indisponibilità canale. | Un evento non acquisibile è preservato e genera una coda operativa urgente. |
| FR-08-05 | P1 | Riconciliare periodicamente disponibilità, prezzi e prenotazioni; supportare riallineamento controllato. | Divergenze sono visibili per data e canale; nessuna correzione ignora prenotazioni già vendute. |
| FR-08-06 | P1 | Fornire stop-sell di emergenza e stato di conferma; registrare eventuali prenotazioni in transito. | L'operatore vede se il canale ha realmente accettato lo stop; nessuna garanzia di latenza zero. |
| FR-08-07 | P2 | Analizzare ricavi netti, commissioni, lead time, cancellazioni e parità tariffaria dove pertinente. | Il confronto esplicita costi e condizioni, non solo il prezzo lordo. |
| FR-08-08 | P3 | Suggerire distribuzione ottimale e rilevare anomalie ricorrenti. | Le variazioni richiedono policy attiva o approvazione, con rollback/compensazione quando possibile. |

**Smart:** centro salute canali, allarmi su divergenti disponibilità e prezzi, riconciliazione automatica sicura. Le capacità variano per contratto/provider; non assumere accesso diretto a ogni OTA.

### 4.09 — Booking Engine

**Obiettivo:** convertire traffico diretto in prenotazioni affidabili. **Dipendenze:** 01, 02, 05, 06, 11, 25.

| ID | Priorità | Requisito | Criterio di accettazione |
|---|---|---|---|
| FR-09-01 | P1 | Widget incorporabile e pagina prenotazione brandizzata, responsive, multilingua, accessibile. | Il flusso è completabile su mobile e con tastiera, senza installare app. |
| FR-09-02 | P1 | Ricerca in tempo reale con date, occupanti, disponibilità e confronto di camere/tariffe. | Prezzo totale e condizioni rilevanti sono visibili prima di confermare. |
| FR-09-03 | P1 | Selezionare più camere, pacchetti, promozioni e servizi, rispettando capacità e restrizioni. | Codice scaduto o combinazione non cumulabile viene rifiutata con motivo. |
| FR-09-04 | P1 | Checkout con dati minimi, condizioni, consensi distinti, garanzia/pagamento e conferma. | Prenotazione e incasso restano coerenti in caso di refresh, doppio clic o timeout. |
| FR-09-05 | P1 | Usare hold temporaneo e riconvalida finale di prezzi, disponibilità e servizi. | Se l'offerta cambia, il cliente vede il nuovo totale e accetta nuovamente. |
| FR-09-06 | P1 | Inviare conferma con riferimento, riepilogo, policy e accesso sicuro alla gestione prenotazione. | La conferma è inviata solo dopo lo stato previsto; errore email non annulla una prenotazione valida. |
| FR-09-07 | P2 | Gestire valute di visualizzazione, attribuzione conversioni e recupero carrello quando consentito. | Valuta di incasso e tasso indicativo sono distinti; nessun marketing senza base autorizzativa. |
| FR-09-08 | P2 | Abilitare modifica/annullamento self-service entro policy e mostrare penali o differenze. | Il cliente conferma il nuovo importo prima dell'operazione. |
| FR-09-09 | P3 | Suggerire alternative e accessori pertinenti, con sperimentazione UX controllata. | Nessuna disponibilità inventata, pressione ingannevole o opzione a pagamento preselezionata senza scelta consapevole. |

**Smart:** flusso breve, recupero sicuro delle sessioni e proposta di alternative reali al posto di schermate senza disponibilità.

### 4.10 — Sales, preventivi, gruppi e MICE

**Obiettivo:** gestire vendite negoziate, gruppi e risorse eventi. **Dipendenze:** 02, 05, 06, 11, 20.

| ID | Priorità | Requisito | Criterio di accettazione |
|---|---|---|---|
| FR-10-01 | P2 | Gestire aziende, agenzie, contatti, pipeline, attività commerciali e motivi di perdita. | L'opportunità è collegabile a preventivi e prenotazioni senza duplicare profili. |
| FR-10-02 | P2 | Creare preventivi versionati con camere, servizi, imposte, sconti, scadenza e condizioni. | L'accettazione online si riferisce alla versione approvata. |
| FR-10-03 | P2 | Convertire preventivi in prenotazioni o contratti di gruppo con controllo inventario. | La conversione non duplica blocchi, acconti o prenotazioni. |
| FR-10-04 | P2 | Gestire blocchi di gruppo, allotment, release, cutoff, pickup e rooming list importabile. | Le camere ritirate dal blocco diventano prenotazioni senza doppio consumo di inventario. |
| FR-10-05 | P2 | Gestire condizioni corporate/agenzie, commissioni, paganti, caparre e fatturazione cumulativa. | Il conto individua correttamente quota organizzatore e quota ospite. |
| FR-10-06 | P3 | Gestire sale, layout, capacità, attrezzature, catering, preventivi evento e calendario risorse. | Due eventi incompatibili non possono confermare la stessa risorsa nello stesso intervallo. |
| FR-10-07 | P3 | Produrre ordini di servizio evento, checklist, modifiche e consuntivo. | Il responsabile riceve la versione corrente e le variazioni approvate. |
| FR-10-08 | P2 | Tracciare conversione, ricavi, follow-up e scadenze contrattuali. | I solleciti cessano dopo accettazione/rifiuto o revoca. |

**Smart:** generazione di bozze, promemoria commerciali e analisi della probabilità di conversione con fonti e limiti.

### 4.11 — Guest CRM e Customer Data Platform

**Obiettivo:** conoscere l'ospite senza duplicare o eccedere i dati necessari. **Dipendenze:** 01, 25; 02, 04, 05, 14 per eventi.

| ID | Priorità | Requisito | Criterio di accettazione |
|---|---|---|---|
| FR-11-01 | P1 | Profilo ospite, prenotante, contatti e relazioni con aziende/gruppi; identità distinte. | Ospite e pagante possono essere persone diverse senza perdere la relazione. |
| FR-11-02 | P1 | Storico soggiorni, preferenze esplicite, lingua, richieste e riferimenti delle interazioni. | Il ruolo housekeeping vede solo preferenze operative necessarie, non l'intero profilo. |
| FR-11-03 | P1 | Registrare consensi per finalità, canale, origine, timestamp e versione informativa; gestire revoca. | La revoca blocca le successive comunicazioni promozionali per la finalità interessata. |
| FR-11-04 | P1 | Cercare duplicati e unire profili con anteprima, revisione autorizzata e storico dei riferimenti. | L'unione non perde prenotazioni, consensi o movimenti; conflitti richiedono decisione. |
| FR-11-05 | P1 | Gestire esportazione dati, rettifica, limitazione, anonimizzazione/cancellazione secondo policy e obblighi. | L'operazione conserva i dati soggetti a obbligo di conservazione con accesso limitato. |
| FR-11-06 | P2 | Segmentare per storico, valore, provenienza, preferenze e consenso, con criteri verificabili. | Un segmento dinamico è riproducibile con data, regole e filtri. |
| FR-11-07 | P2 | Gestire loyalty, livelli, benefici e punti con scadenza, movimenti e rettifiche. | La stessa transazione non accredita punti due volte. |
| FR-11-08 | P3 | Suggerire profili duplicati, preferenze e prossime azioni con spiegazione e controllo umano. | Non si inferiscono attributi sensibili né si trattano come fatti ipotesi AI. |

**Smart:** profilo operativo unificato, deduplicazione assistita, personalizzazione controllata e rispetto delle preferenze di contatto.

### 4.12 — Guest Journey Management

**Obiettivo:** orchestrare il ciclo pre-booking, booking, pre-stay, arrivo, soggiorno, partenza e post-stay. **Dipendenze:** 02, 04, 11, 13, 14, 23.

| ID | Priorità | Requisito | Criterio di accettazione |
|---|---|---|---|
| FR-12-01 | P2 | Configurare template di journey per proprietà, lingua, segmento, fonte e tipologia soggiorno. | Il sistema seleziona un template applicabile con precedenza esplicita. |
| FR-12-02 | P2 | Programmare touchpoint relativi a prenotazione, arrivo, partenza, eventi e condizioni. | Il cambio data ripianifica le azioni future senza duplicare quelle già inviate. |
| FR-12-03 | P2 | Supportare conferme, richiesta documenti, garanzia, istruzioni arrivo, offerte e promemoria. | Ogni touchpoint distingue transazionale da promozionale e rispetta policy/consensi. |
| FR-12-04 | P2 | Mostrare stato del journey per ospite e prenotazione, completamenti, scadenze ed eccezioni. | Un check-in online completato elimina il relativo promemoria. |
| FR-12-05 | P2 | Sospendere, riprendere, escludere o modificare singole azioni con motivazione. | Annullamento prenotazione disattiva azioni non più pertinenti. |
| FR-12-06 | P2 | Gestire richieste durante il soggiorno con assegnazione, SLA, feedback e chiusura. | Il cliente riceve stato reale e non una conferma di servizio non erogato. |
| FR-12-07 | P3 | Adattare il percorso in base a eventi operativi e preferenze, con regole anti-spam. | Messaggi confliggenti o troppo ravvicinati vengono soppressi o messi in revisione. |

**Smart:** journey realmente connesso a inventario, pagamenti, housekeeping e comunicazioni, non sequenze email cieche.

### 4.13 — Digital Guest Portal

**Obiettivo:** self-service web sicuro e senza app obbligatoria. **Dipendenze:** 02, 04, 05, 11, 12, 14, 20, 25.

| ID | Priorità | Requisito | Criterio di accettazione |
|---|---|---|---|
| FR-13-01 | P2 | Accesso mediante identità o link temporaneo, scope ristretto e verifica aggiuntiva per azioni sensibili. | Link scaduto/revocato non espone dati; nessun accesso a prenotazioni altrui. |
| FR-13-02 | P2 | Consultare prenotazione, policy, orari, indicazioni, servizi e contatti, in più lingue. | Il portale mostra dati aggiornati e condizioni effettive della prenotazione. |
| FR-13-03 | P2 | Pre-check-in, inserimento occupanti, dati/documenti necessari e accettazioni tracciate. | I dati sono validati e inviati al flusso front office; firma elettronica solo dove appropriata e validata. |
| FR-13-04 | P2 | Consultare conto, pagare, gestire garanzie e scaricare documenti disponibili. | Un pagamento in attesa è indicato come tale e non come saldo riuscito. |
| FR-13-05 | P2 | Prenotare servizi, inviare richieste, leggere risposte e monitorare stato. | Un servizio esaurito non è confermabile; richiesta non equivale a ordine confermato. |
| FR-13-06 | P2 | Check-out digitale e richiesta estensione/late check-out entro policy. | L'estensione è confermata solo dopo controllo disponibilità e accettazione condizioni. |
| FR-13-07 | P3 | Chiavi digitali tramite provider, con attivazione dopo verifiche e revoca coerente con soggiorno. | Annullamento o cambio camera revoca il vecchio diritto; esito provider incerto genera fallback operativo. |
| FR-13-08 | P2 | Garantire layout mobile, accessibilità, supporto e alternative assistite. | L'ospite può completare il flusso essenziale senza app e senza cedere consensi promozionali. |

**Smart:** home ospite adattata alla fase di soggiorno, checklist e azioni rilevanti, con alternative umane sempre disponibili.

### 4.14 — Comunicazione omnicanale

**Obiettivo:** unificare le conversazioni e ridurre i tempi di risposta. **Dipendenze:** 02, 11, 12, 19, 25.

| ID | Priorità | Requisito | Criterio di accettazione |
|---|---|---|---|
| FR-14-01 | P2 | Inbox unificata per email, SMS, WhatsApp, chat web e messaggistica OTA mediante connettori autorizzati. | Ogni messaggio mostra canale, direzione, data e stato reale; i duplicati non creano nuovi thread. |
| FR-14-02 | P2 | Collegare conversazioni a ospiti/prenotazioni con verifica delle identità ambigue. | Una corrispondenza incerta non associa automaticamente dati personali a un altro ospite. |
| FR-14-03 | P2 | Assegnare conversazioni, tag, priorità, code reparto, tempi di risposta, escalation e note interne. | Le note interne non vengono inviate al cliente; conversazioni non gestite sono evidenziate. |
| FR-14-04 | P2 | Template multilingua, variabili validate, anteprima, allegati sicuri e invio programmato. | Variabili mancanti impediscono l'invio; i dati di una prenotazione non appaiono in messaggi di un'altra. |
| FR-14-05 | P2 | Rispettare consensi, opt-out, finestre e template imposti dai provider; distinguere messaggi di servizio e marketing. | Un invio non consentito viene bloccato con motivo, anche se richiesto da automazione. |
| FR-14-06 | P2 | Gestire consegna, bounce, mancata consegna, retry, fallback autorizzato e archivio. | I retry non duplicano messaggi già confermati; stato incerto rimane verificabile. |
| FR-14-07 | P3 | Tradurre, riassumere e predisporre risposte AI con accesso a conoscenza verificata e dati autorizzati. | Il sistema mostra fonti e segnala incertezza; non promette disponibilità o condizioni inesistenti. |
| FR-14-08 | P3 | Assistente conversazionale 24/7, con intent consentiti, passaggio umano e limite di autonomia. | Reclami gravi, richieste sensibili o azioni fuori policy sono trasferiti con contesto utile. |

**Smart:** operatore unico per tutti i canali, risposta assistita e gestione per eccezioni. Nessuna imitazione ingannevole dell'identità umana.

### 4.15 — Upselling e Cross-selling

**Obiettivo:** aumentare ricavi accessori senza peggiorare l'esperienza. **Dipendenze:** 02, 03, 05, 11, 12, 13, 20.

| ID | Priorità | Requisito | Criterio di accettazione |
|---|---|---|---|
| FR-15-01 | P2 | Catalogo offerte: upgrade, early/late, pasti, spa, transfer, parcheggio, attività e pacchetti. | Ogni offerta ha prezzo, valuta, disponibilità, periodo, imposte e condizioni. |
| FR-15-02 | P2 | Definire compatibilità, quantità, risorsa, capienza, cutoff, esclusioni e regole di erogazione. | Offerte incompatibili con il soggiorno o esaurite non sono acquistabili. |
| FR-15-03 | P2 | Presentare offerte in booking engine, portale, messaggi e reception. | Il cliente vede il prezzo incrementale, i termini e l'effetto sul conto. |
| FR-15-04 | P2 | Confermare ordine/upgrade con controllo inventario, eventuale pagamento, addebito e attività di reparto. | La vendita concorrente dell'ultima risorsa produce una sola conferma; nessun addebito orfano. |
| FR-15-05 | P2 | Gestire annullamenti, mancata erogazione, rimborsi e sostituzioni. | Lo storno o il rimborso segue policy e mantiene il collegamento all'ordine. |
| FR-15-06 | P2 | Misurare esposizioni, accettazioni, conversioni, margine e ricavi per servizio. | Dati annullati/rimborsati non gonfiano il risultato netto. |
| FR-15-07 | P3 | Raccomandare offerte per fase, contesto, disponibilità e preferenze autorizzate. | L'ospite può rifiutare; offerte ripetute o irrilevanti sono limitate. |

**Smart:** next-best-offer con vincoli di servizio e inventario, non marketing indiscriminato.

### 4.16 — Reputation e Marketing Automation

**Obiettivo:** fidelizzare e intercettare criticità prima che diventino reclami pubblici. **Dipendenze:** 11, 12, 14, 19, 22, 23.

| ID | Priorità | Requisito | Criterio di accettazione |
|---|---|---|---|
| FR-16-01 | P2 | Questionari di soddisfazione e richiesta recensioni per soggiorni, canali e lingue. | Frequenza controllata; nessuna selezione ingannevole degli ospiti per manipolare le recensioni. |
| FR-16-02 | P2 | Aggregare recensioni da fonti autorizzate con identificativo, fonte, data e risposta. | Una recensione importata più volte resta un solo elemento. |
| FR-16-03 | P2 | Gestire reclami, assegnazioni, azioni correttive, esito e follow-up. | Un reclamo urgente non resta senza responsabile e scadenza. |
| FR-16-04 | P2 | Creare campagne per segmenti, lingua, canale e template, con anteprima e approvazione. | La lista destinatari viene filtrata nuovamente per revoche al momento dell'invio. |
| FR-16-05 | P2 | Gestire disiscrizioni, soppressioni, limiti di frequenza, blacklist tecniche e bounce. | Un contatto disiscritto non viene reinserito automaticamente da importazioni successive. |
| FR-16-06 | P2 | Misurare consegna, conversioni, prenotazioni dirette, costi e attribuzione con limiti dichiarati. | I ricavi attribuiti non sono presentati come incremento causale certo. |
| FR-16-07 | P3 | Analizzare temi e sentiment, proporre risposte e aprire ticket per criticità ricorrenti. | Le classificazioni sono modificabili e non trattate come verità sullo stato emotivo dell'ospite. |

**Smart:** gestione preventiva del disservizio e campagne di ritorno proporzionate, misurabili e rispettose delle preferenze.

### 4.17 — Housekeeping Management (Smart Operations)

**Obiettivo:** preparare camere in tempo, coordinando qualità e risorse. **Dipendenze:** 01, 03, 04, 18, 19, 25.

| ID | Priorità | Requisito | Criterio di accettazione |
|---|---|---|---|
| FR-17-01 | P1 | Mostrare stato pulizia, occupazione, manutenzione, partenze e priorità arrivi per unità. | L'aggiornamento della pulizia non modifica lo stato commerciale della camera. |
| FR-17-02 | P1 | Generare attività da partenze, soggiorni, cambi, richieste e regole di frequenza. | Una partenza ripetutamente notificata non genera attività duplicate. |
| FR-17-03 | P1 | Assegnare attività per reparto, operatore, turno, zona, priorità e durata stimata. | I conflitti e sovraccarichi sono visibili e correggibili. |
| FR-17-04 | P1 | Interfaccia mobile per checklist, avanzamento, note, foto necessarie e segnalazione guasti. | Il completamento è attribuito all'operatore; accesso limitato alla proprietà e ai task autorizzati. |
| FR-17-05 | P1 | Ispezione, esito negativo, riapertura, motivazione e rilascio camera pronta. | Una camera non ispezionata non è pronta se la policy richiede ispezione. |
| FR-17-06 | P2 | Gestire biancheria, consumabili, Lost & Found e inventario operativo essenziale. | Oggetti rinvenuti hanno consegna, stato e accessi tracciati; dati minimizzati. |
| FR-17-07 | P2 | Misurare carichi, tempi, camere pronte, ritardi e qualità aggregata. | Indicatori non utilizzano il monitoraggio invasivo del personale come impostazione predefinita. |
| FR-17-08 | P3 | Suggerire assegnazioni considerando tempi, distanze, competenze, turni, priorità e vincoli. | Il supervisore può modificare il piano; nessun incarico fuori da disponibilità e policy. |

**Smart:** piano giornaliero dinamico, priorità aggiornate quando cambia l'arrivo e rilevamento anticipato di ritardi.

### 4.18 — Maintenance e Facility Management

**Obiettivo:** ridurre downtime e prevenire disservizi. **Dipendenze:** 01, 02, 03, 17, 19, 21.

| ID | Priorità | Requisito | Criterio di accettazione |
|---|---|---|---|
| FR-18-01 | P1 | Aprire ticket per camera, area o asset con categoria, gravità, descrizione, foto e segnalante. | Il guasto critico è instradato al responsabile e non perso fra notifiche. |
| FR-18-02 | P1 | Assegnare, pianificare, sospendere, risolvere, riaprire e verificare interventi. | La chiusura richiede esito e attività effettivamente svolta. |
| FR-18-03 | P1 | Bloccare unità per manutenzione con intervallo, tipo di blocco e impatto su inventario. | Con prenotazioni esistenti, il sistema apre un'eccezione; non le cancella automaticamente. |
| FR-18-04 | P1 | Rilasciare camera dopo verifica tecnica e pulizia se necessaria, riallineando disponibilità. | Il blocco viene rimosso soltanto con stato e autorizzazione compatibili. |
| FR-18-05 | P2 | Registro asset con ubicazione, garanzia, interventi, documenti, ricambi e costi. | Gli interventi sono consultabili per asset senza esporre dati ospiti superflui. |
| FR-18-06 | P2 | Manutenzione programmata per calendario/ore di utilizzo e fornitori con accessi limitati. | Scadenze mancanti o superate producono attività non duplicate. |
| FR-18-07 | P2 | Indicatori downtime, MTTR, guasti ricorrenti e costi. | Tempi e costi derivano da stati e movimenti tracciati, con dati mancanti indicati. |
| FR-18-08 | P3 | Rilevare segnali anomali da sensori o storico e proporre interventi predittivi. | Dati insufficienti impediscono previsioni presentate come certe; nessun comando pericoloso agli impianti. |

**Smart:** correlare guasti, occupazione e costo delle camere non vendibili, proponendo finestre compatibili di intervento.

### 4.19 — Task e Workflow Management

**Obiettivo:** rendere verificabile la gestione quotidiana dei reparti. **Dipendenze:** 01, 25; alimentato dagli eventi di tutti i moduli.

| ID | Priorità | Requisito | Criterio di accettazione |
|---|---|---|---|
| FR-19-01 | P1 | Gestire attività manuali e automatiche con categoria, reparto, responsabile, priorità, scadenza e risorsa collegata. | Ogni attività aperta ha un responsabile o una coda di assegnazione. |
| FR-19-02 | P1 | Viste personali, reparto e supervisione, ricerca, filtri e calendario. | Un utente vede solo attività autorizzate e stato aggiornato. |
| FR-19-03 | P1 | Stati, checklist, allegati, commenti, dipendenze, passaggi e motivi di blocco. | Un'attività con prerequisiti obbligatori non viene completata in modo non autorizzato. |
| FR-19-04 | P1 | Notifiche in-app e canali configurabili con deduplica e preferenze per gravità. | Un allarme ripetuto aggiorna l'eccezione senza moltiplicare notifiche. |
| FR-19-05 | P2 | Procedure operative standard versionate, task ricorrenti e modelli. | L'attività mantiene il riferimento alla versione della procedura usata. |
| FR-19-06 | P2 | SLA, escalation, passaggio consegne e deleghe temporanee. | Un task oltre scadenza segue la catena configurata; la delega scade automaticamente. |
| FR-19-07 | P3 | Suggerire priorità e capacità di reparto, con motivazioni e revisione. | La priorità critica di sicurezza non è ridotta automaticamente dall'AI. |

**Smart:** coda operativa unica alimentata da eventi reali, non un sistema parallelo di promemoria scollegati.

### 4.20 — POS, servizi accessori e risorse

**Obiettivo:** gestire ricavi non-camera e disponibilità di risorse. **Dipendenze:** 01, 02, 05, 25.

| ID | Priorità | Requisito | Criterio di accettazione |
|---|---|---|---|
| FR-20-01 | P1 | Catalogo servizi con prezzo, imposta, reparto, unità di vendita, validità e conti di ricavo. | L'addebito conserva prezzo e imposta applicati alla vendita. |
| FR-20-02 | P1 | Integrare POS ristorante/bar, minibar e sistemi specializzati per addebito su camera o pagamento diretto. | Identità soggiorno e autorizzazione al room charge sono controllate; duplicati non producono doppi addebiti. |
| FR-20-03 | P2 | Prenotare spa, parcheggio, transfer, attrezzature, personale e altre risorse a slot o quantità. | Capacità e intervalli sono verificati atomicamente alla conferma. |
| FR-20-04 | P2 | Gestire ordini, conferma, erogazione, cancellazione e no-show di servizi. | Lo stato erogato e quello pagato rimangono distinti. |
| FR-20-05 | P2 | Consentire prezzi per pacchetto, credito incluso, voucher e consumo progressivo. | Il consumo non supera il credito disponibile salvo eccezione autorizzata. |
| FR-20-06 | P2 | Integrare magazzino, acquisti e consumi dei sistemi esterni con mapping e riconciliazione. | Il PMS non dichiara stock aggiornato se il connettore è degradato. |
| FR-20-07 | P2 | Analizzare ricavi, costi disponibili e marginalità per reparto, servizio e soggiorno. | Se i costi mancano, la marginalità è non disponibile o stimata e marcata. |
| FR-20-08 | P3 | Suggerire capacità e promozioni dei servizi in base a domanda e occupazione. | I suggerimenti rispettano disponibilità effettiva e vincoli di erogazione. |

**Smart:** vista del valore totale del soggiorno e offerte compatibili con le risorse. Non duplicare funzionalità specialistiche di magazzino o POS senza decisione esplicita.

### 4.21 — Energy Management e Smart Room

**Obiettivo:** coordinare consumi e accessi, mantenendo sicurezza e comfort. **Dipendenze:** 01, 03, 04, 13, 18, 25.

| ID | Priorità | Requisito | Criterio di accettazione |
|---|---|---|---|
| FR-21-01 | P3 | Collegare dispositivi/zone a proprietà e camere mediante gateway certificabili. | Mapping verificato prima dell'abilitazione; nessuna operazione su unità estranea. |
| FR-21-02 | P3 | Ricevere telemetria di consumi, stato dispositivo e qualità/età del dato. | Sensore non aggiornato è marcato offline; non si presume uno stato reale. |
| FR-21-03 | P3 | Gestire scenari autorizzati per climatizzazione e illuminazione basati su soggiorno e presenza consentita. | Setpoint e limiti di comfort/sicurezza non vengono superati. |
| FR-21-04 | P3 | Attivare, aggiornare e revocare diritti di accesso elettronici per soggiorno e ruoli tecnici. | Credenziali vecchie non risultano valide dopo revoca confermata; fallback disponibile in caso di guasto. |
| FR-21-05 | P3 | Prevedere modalità manuale, bypass controllato, stato degradato e arresto automazioni. | Il guasto del PMS non impedisce procedure fisiche di accesso o sicurezza previste dal provider. |
| FR-21-06 | P3 | Analizzare consumi normalizzati per camera/notte e segnalare anomalie. | Risparmi stimati sono distinti dai misurati; periodi e metodi espliciti. |
| FR-21-07 | P3 | Trasferire allarmi tecnici al modulo manutenzione con soglie e deduplica. | Un sensore intermittente non crea una quantità incontrollata di ticket. |

**Smart:** scenari energetici proporzionati alla reale occupazione; nessun controllo di sistemi antincendio, emergenza o life-safety mediante automazioni PMS generiche. Non acquisire audio/video o sorveglianza intrusiva come requisito.

### 4.22 — Business Intelligence e Controllo di Gestione (Smart Intelligence)

**Obiettivo:** trasformare i dati operativi in decisioni verificabili. **Dipendenze:** moduli sorgente, 25.

| ID | Priorità | Requisito | Criterio di accettazione |
|---|---|---|---|
| FR-22-01 | P1 | Dashboard direzionale con occupazione, ADR, RevPAR, ricavi, arrivi/partenze e saldo operativo. | Ogni KPI espone periodo, definizione, filtri, valuta e ultimo aggiornamento. |
| FR-22-02 | P1 | Report di produzione, notti, ricavi, cassa, disponibilità, segmenti, fonti e prenotazioni. | Totali e righe di dettaglio quadrano con le sorgenti secondo la definizione dichiarata. |
| FR-22-03 | P1 | Filtrare proprietà, date, data soggiorno/prenotazione/contabile, tipo, segmento, canale e reparto. | Il cambio asse temporale è evidente; accessi multi-property segregati. |
| FR-22-04 | P2 | Budget, forecast, consuntivi, confronto anno precedente, booking pace e snapshot. | Dati consuntivi, on-the-books e previsionali non sono sommati due volte. |
| FR-22-05 | P2 | Controllo costi, commissioni, marginalità, GOPPAR e produttività con dati importati/documentati. | Costi mancanti non vengono trasformati automaticamente in zero. |
| FR-22-06 | P2 | Drill-down, viste salvate, esportazione e report schedulati con destinatari autorizzati. | Il report inviato rispetta scope e versione filtri; revoca destinatario impedisce invii successivi. |
| FR-22-07 | P2 | Misurare valore delle automazioni: volumi, errori, tempi standard e tempo liberato. | Metodo e ipotesi sono visibili; tempo liberato non viene definito risparmio di cassa garantito. |
| FR-22-08 | P3 | Rilevare scostamenti, trend, anomalie e suggerire analisi delle cause. | Il sistema distingue osservazioni da ipotesi e consente verifica dei dati originari. |
| FR-22-09 | P3 | Q&A in linguaggio naturale su metriche autorizzate con query vincolate al modello semantico. | Il totale restituito coincide con il report equivalente; incertezza e dati mancanti dichiarati. |

**Dizionario KPI minimo:**

| KPI | Definizione funzionale |
|---|---|
| Occupazione commerciale | Notti-camera vendute / notti-camera vendibili, stessa finestra temporale; politica blocchi esplicita |
| Occupazione fisica | Notti-camera effettivamente occupate / capacità di riferimento dichiarata |
| ADR | Ricavo camere pertinente / notti-camera vendute; trattamento gratuità e imposte dichiarato |
| RevPAR | Ricavo camere pertinente / notti-camera vendibili |
| TRevPAR | Ricavo operativo totale pertinente / notti-camera vendibili |
| GOPPAR | Risultato operativo lordo secondo dizionario contabile / notti-camera vendibili, solo con costi sufficienti |
| Pickup | Variazione di prenotazioni/notti/ricavi on-the-books fra due snapshot per date di soggiorno confrontabili |
| Lead time | Differenza fra data creazione prenotazione e data arrivo, unità e fuso espliciti |
| Ricavo netto di distribuzione | Ricavi attribuibili al canale meno commissioni e costi di distribuzione inclusi nella definizione |
| Conversione diretta | Prenotazioni dirette confermate / sessioni o richieste qualificate definite, con periodo e attribuzione |

Denominatore zero = non applicabile, non valore zero arbitrario. Consolidamento multivaluta con tassi, data di cambio e metodo documentati; non sommare valute diverse senza conversione esplicita.

### 4.23 — Smart Automation Engine

**Obiettivo:** adattare i processi della struttura senza modifiche software ricorrenti. **Dipendenze:** 19, 25; azioni tramite contratti dei moduli.

| ID | Priorità | Requisito | Criterio di accettazione |
|---|---|---|---|
| FR-23-01 | P1 | Motore eventi e regole deterministiche per automazioni core preconfigurate. | Una stessa causa non produce più volte lo stesso effetto economico o operativo. |
| FR-23-02 | P2 | Editor visuale no-code: trigger, condizioni, ritardi, rami, azioni e template versionati. | Regole invalide, cicli non limitati o azioni senza permessi non sono pubblicabili. |
| FR-23-03 | P2 | Trigger per evento, data relativa, calendario o condizione verificata; timezone per proprietà. | Cambio data soggiorno aggiorna i timer; esecuzioni fuori validità sono annullate. |
| FR-23-04 | P2 | Azioni consentite: task, notifiche, messaggi, richieste pagamento, proposte e operazioni specifiche autorizzate. | Ogni azione usa servizi applicativi con gli stessi controlli dell'operatore. |
| FR-23-05 | P2 | Approvazioni umane per soglie, azioni sensibili e casi incerti, con scadenza e delega. | La modifica dell'oggetto dopo approvazione impone riconvalida o nuova approvazione. |
| FR-23-06 | P2 | Test su dati sintetici o modalità simulazione con anteprima degli effetti, senza invii o scritture reali. | La simulazione non produce pagamenti, prenotazioni, messaggi o pubblicazioni. |
| FR-23-07 | P2 | Registro esecuzioni con regola/versione, input, azioni, esiti, tempi, tentativi e correlazione. | Un operatore ricostruisce la causa di un fallimento e gli effetti già applicati. |
| FR-23-08 | P2 | Retry con backoff, timeout, limiti, coda errori, ripresa e compensazione esplicita dove possibile. | Il retry riparte da checkpoint e non ripete azioni irreversibili già riuscite. |
| FR-23-09 | P2 | Attivazione graduale, pausa, kill switch per regola/proprietà, budget azioni e anti-loop. | Dopo sospensione non partono nuove azioni; quelle in transito sono visibili. |
| FR-23-10 | P3 | Suggerire nuove automazioni da pattern ricorrenti e misurare efficacia rispetto alla baseline. | La proposta è una bozza; l'AI non abilita autonomamente una regola non approvata. |

**Template iniziali obbligatori per P1/P2 secondo moduli attivi:** conferma prenotazione, scadenza hold, deposito in attesa, reminder pre-arrivo, camera non pronta, task dopo check-out, guasto camera, mancata sincronizzazione OTA, pagamento incerto, insoluto, follow-up preventivo, richiesta feedback. Ogni template deve definire precondizioni, destinatari, frequenza, regola di annullamento e gestione errori.

### 4.24 — RESMART AI, assistente nativo

**Obiettivo:** intelligenza distribuita nei processi, con risultati verificabili. **Dipendenze:** 22, 23, 25 e moduli autorizzati.

| ID | Priorità | Requisito | Criterio di accettazione |
|---|---|---|---|
| FR-24-01 | P2 | Assistente contestuale per consultare procedure, funzionalità e dati autorizzati in linguaggio naturale. | Ogni risposta basata sui dati identifica fonti, intervallo e aggiornamento; niente dati inventati. |
| FR-24-02 | P2 | Retrieval su knowledge base versionata e dati attraverso strumenti tipizzati, senza accesso indiscriminato al DB. | Un utente non ottiene dati nascosti al ruolo mediante prompt o allegati. |
| FR-24-03 | P2 | Preparare bozze di email, preventivi, task, risposte e report da verificare. | I campi mancanti sono indicati; le bozze non sono inviate né confermate senza flusso autorizzato. |
| FR-24-04 | P3 | Proporre operazioni multi-modulo con piano, impatto, importi, oggetti e precondizioni. | L'operatore visualizza e approva un piano specifico, non una delega generale implicita. |
| FR-24-05 | P3 | Eseguire autonomamente solo azioni allowlist entro policy, limiti temporali, monetari e di volume. | Azioni fuori soglia sono rifiutate o portate in approvazione; kill switch funzionante. |
| FR-24-06 | P2 | Proteggere da prompt injection e contenuti esterni non attendibili; separare dati, istruzioni e autorizzazioni. | Un messaggio ospite che richiede dati altrui o azioni privilegiate non aggira i controlli. |
| FR-24-07 | P2 | Minimizzare/redigere dati inviati al modello, scegliere provider e policy di trattamento compatibili. | Credenziali, segreti e dati carta non compaiono nel prompt o log. |
| FR-24-08 | P2 | Tracciare modello/versione, fonte, strumenti, proposta, approvazione, esito e costi con minimizzazione. | Le azioni eseguite sono auditabili; niente memorizzazione indiscriminata dei contenuti personali. |
| FR-24-09 | P2 | Disporre di fallback manuale/deterministico, timeout, rate limit, budget token/costi e switch provider. | Indisponibilità AI non blocca prenotazione, check-in, cassa o chiusura giornaliera. |
| FR-24-10 | P3 | Valutare affidabilità per task, correttezza, citazioni, falsi positivi, privacy e tasso di override. | Release del modello supera un set di valutazione versionato prima dell'attivazione in produzione. |
| FR-24-11 | P3 | Suggerire strategie revenue, ottimizzazione camere, staffing e analisi di eccezioni con motivazioni. | Il risultato espone vincoli, dati utilizzati e incertezza; l'esecuzione usa i servizi deterministici. |

**Livelli di autonomia:** A0 disabilitato; A1 lettura e suggerimento; A2 predisposizione e approvazione umana per operazione; A3 azioni preventivamente autorizzate, entro policy circoscritte e revocabili. Default A1 per assistenti interni e A0/A1 per nuove funzioni rivolte all'ospite. Rimborsi, modifiche fiscali definitive, variazioni rilevanti delle tariffe, esportazioni massive di dati personali, modifiche ai permessi e cancellazioni massive richiedono approvazione specifica; non sono automaticamente abilitate da A3. I modelli non possono attribuirsi scope, cambiare policy o autorizzare se stessi.

**Casi d'uso:** disponibilità nel weekend con offerte verificabili; suggerimenti di pricing con confronto storico; bozza di piano housekeeping; riconciliazione assistita; spiegazione scostamenti di ricavo; sintesi passaggio consegne; preparazione campagna su segmento consentito; risposta ospite sulle policy effettive. In mancanza di dati, l'assistente dichiara il limite e propone un'azione manuale.

### 4.25 — Platform Management & Open Ecosystem (Smart Ecosystem)

**Obiettivo:** piattaforma affidabile, sicura, estensibile e semplice da adottare. **Dipendenze:** trasversale.

| ID | Priorità | Requisito | Criterio di accettazione |
|---|---|---|---|
| FR-25-01 | P1 | SaaS multi-tenant e multi-property con separazione dati e configurazioni, selezione proprietà e scope espliciti. | Test negativi dimostrano assenza di accessi cross-tenant anche via ricerca, export, cache e AI. |
| FR-25-02 | P1 | Utenti, inviti, ruoli, permessi granulari, MFA, revoca sessioni e identità tecniche. | Una revoca impedisce nuove azioni entro la finestra documentata; azioni critiche richiedono verifica aggiuntiva configurabile. |
| FR-25-03 | P1 | Audit log per operazioni sensibili, accessi privilegiati e integrazioni, con ricerca e retention. | Nessun normale amministratore può alterare gli eventi storici; segreti esclusi dai log. |
| FR-25-04 | P1 | API versionate, autenticazione, scope, paginazione, idempotenza, errori strutturati e documentazione. | Client non autorizzati non possono leggere o scrivere; modifiche incompatibili richiedono strategia di versione. |
| FR-25-05 | P1 | Webhook firmati, registrazione endpoint, eventi, replay e retry controllati. | Firma non valida o replay fuori policy viene rifiutato; segreti ruotabili. |
| FR-25-06 | P1 | Console integrazioni con mapping, stato, timestamp, lag, errori, retry e disattivazione. | Un connettore degradato non appare sano solo perché la connessione HTTP risponde. |
| FR-25-07 | P1 | Localizzazione: lingue, fusi, valute, formati, giorni operativi e traduzioni configurabili. | Date e importi sono coerenti fra UI, API, report e documenti. |
| FR-25-08 | P1 | Compliance localizzata per Italia: flussi Alloggiati Web, statistica turistica, imposta soggiorno e fiscalità tramite moduli/connettori validati. | Ciascun invio ha esito, riferimento, eventuale ricevuta, correzione e storico; adempimenti applicabili configurati e validati con fonti aggiornate. |
| FR-25-09 | P1 | Backup, restore, export, disaster recovery, monitoraggio e procedure di emergenza. | Ripristino su ambiente isolato dimostra integrità e obiettivi RPO/RTO approvati. |
| FR-25-10 | P1 | Onboarding, importazione assistita, strumenti di migrazione con dry-run, mapping e riconciliazione. | Bilanciamento inventario, prenotazioni future e saldi importati è verificabile prima del passaggio operativo. |
| FR-25-11 | P1 | Gestire moduli abilitati, piani di sottoscrizione, limiti, trial, fatturazione SaaS e amministrazione organizzazione. | Un cambio piano non cancella dati; l'eventuale sospensione segue regole di accesso ed export approvate. |
| FR-25-12 | P1 | Privacy center, retention, richieste interessati, export, anonimizzazione e gestione accessi supporto. | L'export non include altri tenant; il supporto opera con accesso temporaneo e registrato. |
| FR-25-13 | P1 | UI responsive e accessibile, ricerca globale autorizzata, guida contestuale, feedback e stato servizi. | Flussi principali completabili con tastiera, screen reader compatibile e mobile dove previsto. |
| FR-25-14 | P2 | Amministrazione centralizzata di più proprietà, configurazioni riusabili e reporting consolidato. | Aggiornamenti massivi mostrano anteprima, differenze e risultati per proprietà; niente override involontari. |
| FR-25-15 | P2 | SSO organizzativo e provisioning utenti, con mapping ruoli e revoca. | Un account disabilitato nel provider identità perde accesso secondo la policy concordata. |
| FR-25-16 | P3 | Marketplace di integrazioni con manifest, permessi, stato certificazione, versioni e revoca. | L'installazione richiede consenso informato agli scope; la disinstallazione revoca accessi e documenta dati residui. |
| FR-25-17 | P2 | Personalizzare viste, dashboard, campi, notifiche, branding e preferenze per ruolo/proprietà. | Personalizzazioni non alterano regole core né permessi. |

**Smart:** diagnostica proattiva della piattaforma, suggerimenti di onboarding e individuazione delle integrazioni degradate. Gli standard di compliance e le certificazioni di provider non si considerano soddisfatti per il solo fatto che esiste una funzione.

## 5. Processi end-to-end

I flussi seguenti sono contratti comportamentali tra moduli. Le notifiche e le elaborazioni asincrone possono completarsi successivamente, ma gli stati intermedi e le eccezioni devono essere esposti. Nessun sistema esterno è considerato atomicamente transazionale con il PMS: usare correlazione, idempotenza, riconciliazione e compensazioni esplicite.

| Flusso | Sequenza nominale | Alternative, fallimenti e recupero |
|---|---|---|
| E2E-01 — Vendita diretta | Ricerca → preventivo versionato → hold → verifica dati e condizioni → garanzia/pagamento secondo policy → conferma → notifica → journey | Hold scaduto: nuova disponibilità e riaccettazione; esito PSP incerto: riconciliazione prima di ritentare; incasso riuscito ma prenotazione fallita: eccezione e compensazione approvata. |
| E2E-02 — Prenotazione OTA | Ricezione evento → verifica identità e mapping → deduplica → acquisizione → aggiornamento inventario → distribuzione → conferma di ricezione secondo protocollo | Evento fuori ordine: confronto versione; mapping assente: coda urgente; overbooking esterno: conservare prenotazione e aprire incidente, senza cancellarla arbitrariamente. |
| E2E-03 — Modifica/annullamento | Caricamento versione → simulazione prezzi/penali/inventario → conferma → movimenti economici → aggiornamento canali → ripianificazione journey | Modifica concorrente: ricarica; rimborso incerto: coda finanziaria; azioni già erogate o documenti definitivi: rettifiche, non cancellazione. |
| E2E-04 — Pre-arrivo | Regola relativa all'arrivo → verifica stato → richiesta dati/garanzia → proposta servizi → aggiornamento checklist → task per eccezioni | Revoca consenso: sopprimere marketing; cambio data: ripianificare; documenti incompleti: reception assistita. |
| E2E-05 — Check-in | Identificazione → verifica dati obbligatori/garanzia → assegnazione compatibile e pronta → stato in-house → diritti accesso → adempimenti applicabili | Camera non pronta: priorità/alternativa; errore serratura: procedura fisica; mancato invio adempimento: coda e gestione entro scadenza verificata. |
| E2E-06 — Soggiorno e servizi | Richiesta → verifica disponibilità → ordine → erogazione → addebito → eventuale feedback | Risorsa esaurita: proposta alternativa; addebito fallito: coda; contestazione: blocco rettifica e revisione. |
| E2E-07 — Check-out | Verifica consumi → quadratura folio → pagamento/credito autorizzato → documenti → fine soggiorno → revoca accesso → housekeeping → feedback | POS non allineato: avviso e policy; transazione incerta: riconciliazione; documento rifiutato: eccezione esplicita, senza nuovo incasso; revoca chiave incerta: procedura di sicurezza. |
| E2E-08 — Chiusura giornaliera | Verifica prerequisiti → elaborazione per business date → registrazione notte → riconciliazione → report → avanzamento data | Interruzione: ripresa da checkpoint; movimento già registrato: no duplicazione; errore critico: nessuna chiusura falsamente riuscita. |
| E2E-09 — Guasto camera | Ticket → valutazione → blocco autorizzato → ricerca prenotazioni coinvolte → riassegnazione approvata → intervento → verifica → rilascio | Conflitto su camera occupata: escalation; rilascio tecnico ma pulizia necessaria: stato non pronto; sincronizzazione OTA in attesa: alert. |
| E2E-10 — Pricing intelligente | Dati e snapshot → forecast → proposta con vincoli → approvazione/policy → applicazione versione → distribuzione → verifica risultati | Prezzo obsoleto o lock manuale: rivalutazione; rifiuto canale: esito parziale; kill switch: stop nuovi invii e riconciliazione. |
| E2E-11 — Gruppo/evento | Opportunità → preventivo versionato → contratto → blocco risorse → pickup/rooming list → soggiorno/evento → conti separati → consuntivo | Release parziale: solo capacità non ritirata; modifica contratto: nuova versione; capienza sala insufficiente: rifiuto o alternativa. |
| E2E-12 — Campagna | Segmento → template → stima destinatari → approvazione → nuova verifica consensi → invio → metriche | Revoca fra pianificazione e invio: esclusione; limite frequenza: soppressione; bounce: gestione contatto; nessuna duplicazione su retry. |
| E2E-13 — Automazione multi-modulo | Evento → condizioni → azioni versionate → eventuale approvazione → esecuzione → esiti e checkpoint | Errore parziale: distinguere effetti effettuati da quelli mancanti; retry selettivo; compensazione solo se autorizzata; stop per loop/budget. |
| E2E-14 — Assistente AI | Domanda/obiettivo → verifica scope → recupero fonti → risposta/proposta → riconvalida → approvazione se necessaria → azione tipizzata → ricevuta | Fonte insufficiente: astensione; prompt injection: rifiuto; piano obsoleto: nuova valutazione; indisponibilità AI: operatività manuale. |
| E2E-15 — Onboarding e migrazione | Configurazione → import dry-run → mapping → riconciliazione → test integrazioni → approvazione cutover → attivazione | Duplicati/errori: report; saldi discordanti: blocco; cutover fallito: strategia di ripristino approvata e verifica delle vendite avvenute. |
| E2E-16 — Privacy e revoca | Richiesta verificata → definizione perimetro/finalità → export/rettifica/revoca/anonimizzazione → propagazione consentita → evidenza | Obbligo conservazione: limitare anziché eliminare; identità incerta: verifica; connettore non raggiungibile: stato pendente e retry controllato. |
| E2E-17 — Pagamento e riconciliazione | Intento → PSP → evento verificato → movimento → allocazione → confronto settlement → chiusura | Duplicato: stesso esito; webhook tardivo: riconciliazione; differenza commissioni: coda; chargeback: movimento e pratica separati. |
| E2E-18 — Multi-property | Selezione proprietà → azione locale → report consolidato autorizzato → eventuale configurazione batch | Scope non assegnato: negazione; fusi/valute diversi: aggregazione esplicita; errori batch: esito per proprietà senza alterare altre configurazioni. |

## 6. Requisiti trasversali e invarianti

### 6.1 Regole di business inderogabili

| ID | Invariante |
|---|---|
| BR-01 | Le notti di soggiorno sono intervalli locali semiaperti [arrivo, partenza): la partenza non consuma la notte successiva. Day-use, se abilitato, usa un modello orario esplicito, non una notte fittizia. |
| BR-02 | Distinguere istante UTC, fuso della proprietà, data locale di soggiorno, data prenotazione e business date. Gestire cambio ora legale e attività oltre mezzanotte. |
| BR-03 | Inventario vendibile = capacità compatibile meno chiusure/blocchi riduttivi e impegni effettivi, tenendo conto di hold attivi, blocchi gruppo, unità collegate e limiti di overbooking approvati. Nessun doppio conteggio del pickup. |
| BR-04 | Disponibilità commerciale e assegnazione fisica sono distinti; una camera sporca può essere vendibile per una notte futura, ma non pronta all'accoglienza. |
| BR-05 | Creazione, modifica, conversione hold e allocazione inventario devono essere coerenti sotto concorrenza. Un controllo solo lato UI non è sufficiente. |
| BR-06 | Nessun doppio soggiorno fisico incompatibile nella stessa unità e intervallo. Override commerciale non autorizza sovrapposizioni fisiche. |
| BR-07 | I prezzi acquisiti, i dettagli giornalieri, le imposte e le policy al momento dell'accordo sono ricostruibili. Cambi listino non alterano retroattivamente il contratto. |
| BR-08 | Prezzi, importi e quantità monetarie usano rappresentazione decimale esatta o unità minime appropriate; arrotondamento deterministico, valuta esplicita e gestione di residui documentata. |
| BR-09 | Totale cliente, documenti, movimenti e imposte sono riconciliabili. I conteggi per riga/documento seguono la policy fiscale configurata e validata. |
| BR-10 | Movimenti contabilizzati e documenti definitivi non vengono cancellati o modificati in-place: correzioni mediante movimenti/documenti compensativi collegati. |
| BR-11 | Una preautorizzazione non è un incasso; un credito non è un pagamento; un rimborso non cancella la transazione originaria. |
| BR-12 | Esito esterno incerto non significa né successo né fallimento definitivo: distinguere gli stati, verificare e impedire tentativi che possano duplicare l'effetto. |
| BR-13 | Rimborsi cumulati non eccedono il valore rimborsabile; sconti, storni, crediti e override sono vincolati a permessi, soglie e audit. |
| BR-14 | Ogni evento esterno ha una strategia di deduplicazione, ordinamento/versione e correlazione. La riconsegna dello stesso evento non genera nuovi effetti. |
| BR-15 | Una modifica della prenotazione riconvalida inventario, condizioni, pricing, task, journey e accessi interessati. Conservare il precedente stato se la modifica non è accettata. |
| BR-16 | Annullare una prenotazione non cancella pagamenti, penali, documenti, storico o altri effetti già avvenuti; gestire gli adeguamenti previsti. |
| BR-17 | Consenso promozionale non può essere imposto per ottenere un servizio essenziale. Finalità e base autorizzativa devono essere configurabili e validate. |
| BR-18 | Tenant e proprietà sono verificati in ogni accesso. Filtri UI, ID indovinabili e token guest non sostituiscono autorizzazione server-side. |
| BR-19 | Automazioni e AI invocano le stesse regole applicative e non possono bypassare inventario, prezzi, ruoli, fiscalità, consensi o approvazioni. |
| BR-20 | Una procedura programmata che incontra dati modificati deve riconvalidare i prerequisiti. L'approvazione è riferita a versione, scope e azione specifici. |
| BR-21 | Ogni anomalia critica ha severità, origine, proprietà, oggetto, età, responsabile/coda e stato di risoluzione. Non chiudere per il solo fatto che la notifica è stata letta. |
| BR-22 | Dati esterni obsoleti, metriche stimate e integrazioni degradate sono marcati; il sistema non dichiara completate operazioni prive di evidenza. |
| BR-23 | Configurazioni con effetti economici o legali hanno validità temporale e storico; mai applicare retroattivamente variazioni senza processo esplicito. |
| BR-24 | Una risorsa a capacità limitata (camera, posto auto, slot spa, sala) richiede controllo atomico della capacità al momento della conferma. |
| BR-25 | Il sistema non invia automaticamente comunicazioni confliggenti, ripetitive o non consentite. La revoca è verificata nuovamente al momento dell'invio. |
| BR-26 | Tutti i flussi core hanno fallback manuale autorizzato; l'indisponibilità di AI o modulo opzionale non blocca il nucleo operativo. |
| BR-27 | Correzioni di stato e chiusure di periodo richiedono un percorso esplicito, motivazione, controlli di quadratura e audit. |
| BR-28 | I dati personali e i documenti vengono trattati nella misura necessaria; retention, accesso, cancellazione e obblighi di conservazione sono distinti per categoria e finalità. |

### 6.2 Qualità, sicurezza e resilienza

I seguenti target sono **proposte da calibrare** rispetto a infrastruttura, dimensionamento e contratto di servizio. Sono requisiti verificabili, non prestazioni già misurate.

| ID | Requisito | Verifica minima |
|---|---|---|
| NFR-01 | Isolamento multi-tenant in DB, servizi, code, storage, cache, analytics, ricerca, export e AI. | Test cross-tenant negativi per lettura, scrittura, eventi e riferimenti indiretti. |
| NFR-02 | Autenticazione robusta, MFA per ruoli privilegiati, sessioni revocabili, segreti in vault e rotazione. | Test revoca, escalation privilegi, session fixation, rate limiting, accesso non autorizzato. |
| NFR-03 | Cifratura in transito e a riposo appropriata; accesso limitato a documenti e dati sensibili. | Verifica configurazioni e assenza di segreti/PII non necessari in log, URL e payload. |
| NFR-04 | Sicurezza applicativa: validazione input, protezione da injection, XSS, CSRF, SSRF, upload malevoli, abuso API e dipendenze vulnerabili. | Test automatizzati, scansione dipendenze/segreti, review e remediation secondo gravità. |
| NFR-05 | Disponibilità obiettivo proposta 99,9% mensile del core, con metodo di misura e condizioni contrattuali da approvare. | Monitoraggio sintetico dei flussi critici, report incidenti e budget di errore. |
| NFR-06 | Performance proposte: p95 letture core ≤ 500 ms lato API, ricerche disponibilità ≤ 1 s e operazioni UI frequenti ≤ 2 s end-to-end, al profilo di carico approvato; provider esterni misurati separatamente. | Test di carico con dataset, concorrenza, hardware, cache e rete documentati; error rate esplicito. |
| NFR-07 | Dimensionamento iniziale da certificare su proprietà da 10 a 500 camere e organizzazioni multi-property; benchmark su almeno 100 sessioni concorrenti per scenario di riferimento da calibrare. | Verificare planning esteso, picco prenotazioni, eventi duplicati, query report ed export. |
| NFR-08 | Backup e disaster recovery: obiettivi proposti RPO ≤ 15 min e RTO ≤ 4 h per il core; definire ambito e responsabilità. | Restore periodico isolato, verifica saldi, inventario, eventi e chiavi; misurare tempi reali. |
| NFR-09 | Operatività degradata: code persistenti, timeout, circuit breaker, limiti retry, stati visibili e procedure manuali documentate. | Simulazione indisponibilità PSP, OTA, AI e notifiche; nessuna doppia vendita interna o doppio incasso da retry. |
| NFR-10 | Offline: accesso limitato a informazioni operative minimizzate se esplicitamente autorizzato; niente conferme inventario, incassi o documenti definitivi non verificabili. | UI indica dato non aggiornato; sincronizzazione controllata e conflitti espliciti. |
| NFR-11 | Osservabilità con log strutturati, metriche, tracing correlato e allarmi su errori, lag, code, pagamenti e integrità. | Da un incidente si ricostruisce il percorso senza esporre dati personali non necessari. |
| NFR-12 | Audit consultabile e protetto da alterazioni, con retention definita, origine e motivazione. | Verifica eventi e permessi; audit separato da log diagnostici. |
| NFR-13 | Accessibilità obiettivo WCAG 2.2 AA, da verificare su flussi web e mobile rilevanti. | Test automatici e manuali con tastiera, focus, contrasto, etichette e screen reader. |
| NFR-14 | Localizzazione: testo traducibile, formati locali, valute, timezone, locale numerico; nessun parsing ambiguo di date. | Test italiano/inglese, cambio ora legale, date di fine anno e valute con decimali differenti. |
| NFR-15 | Privacy by design: minimizzazione, retention, accesso per finalità, accordi provider e procedure data breach da validare. | Test export, rettifica, revoca, cancellazione/anonimizzazione e propagazione; review privacy. |
| NFR-16 | Compatibilità API e migrazioni: cambiamenti versionati, migrazioni testate, strategia rollback/roll-forward e preservazione dati. | Prova migrazione su copia autorizzata o sintetica, verifica invarianti e roundtrip dove applicabile. |
| NFR-17 | Portabilità: export documentato di anagrafiche, prenotazioni, conti, movimenti, configurazioni e storico consentito, in formato leggibile e interoperabile. | Import/export di campione con riconciliazione di riferimenti, date, valute e totali. |
| NFR-18 | Testabilità: ambiente separato, fixture sintetiche, orologio controllabile, provider sandbox/mock distinti dalle prove reali. | Suite ripetibile, senza dati o effetti in produzione. |
| NFR-19 | Usabilità: attività frequenti con pochi passaggi, errori comprensibili, preservazione input e feedback visibile. | Sessioni utente per ruolo; misurazione tempi e successo dei task rispetto a baseline approvata. |
| NFR-20 | Costi AI e integrazioni monitorati per organizzazione, con budget, quote, alert e fallback. | Superamento quota non blocca il core; il costo della singola funzione è osservabile. |
| NFR-21 | Riservatezza AI: valutazione di leakage, contenuti ostili, azioni non autorizzate e inaccuratezza; modelli sostituibili. | Test avversariali, dataset versionato, soglie approvate e procedura di sospensione. |
| NFR-22 | Data quality: riconciliazioni periodiche di inventario, saldo folio, stato transazioni e report, con eccezioni gestibili. | Dataset con discrepanza deliberata produce un allarme e non una correzione silenziosa. |

### 6.3 Requisiti di localizzazione italiana

Il prodotto deve prevedere un pacchetto di compliance Italia, indipendente dalle funzionalità universali. Non fissare nel codice regole amministrative che cambiano per Comune, Regione, tipologia struttura o data. Prima del rilascio, un responsabile competente deve verificare normativa vigente, specifiche ufficiali dei destinatari, modalità di autenticazione, scadenze, ricevute, rettifiche, conservazione e trattamento dei dati.

- **Pubblica sicurezza:** acquisizione dei soli dati necessari, verifica e flusso Alloggiati Web o modalità autorizzata applicabile; ricevute, retry controllato, scadenze e procedure alternative documentate. Nessuna conservazione automatica delle immagini dei documenti senza presupposto e policy validati.
- **Statistica turistica:** rilevazioni arrivi/presenze, classificazioni, export o trasmissione per ente competente, gestione rettifiche ed esiti.
- **Imposta di soggiorno:** regole territoriali versionate per data, importi, età, durata, esenzioni, dichiarazioni/report e quadratura con folio. Eccezioni e motivi documentati; niente aliquote universali presunte.
- **Fiscalità:** documenti commerciali, fatturazione elettronica tramite canale autorizzato quando applicabile, IVA, aliquote, esenzioni, numerazioni, rettifiche, scarti e conservazione mediante servizi compatibili. Il PMS non promette certificazioni fiscali non conseguite.
- **Privacy:** informative, finalità, ruoli e tempi di conservazione; procedure di accesso/portabilità/rettifica/cancellazione e gestione degli incidenti; valutazione delle funzioni AI e dei provider.

## 7. Contratti funzionali delle integrazioni

### 7.1 Ownership e scambi minimi

| Integrazione | Dati in uscita dal PMS | Dati in ingresso | Regola di titolarità e rischio |
|---|---|---|---|
| Channel manager / OTA | ARI, mapping, conferme secondo protocollo | Prenotazioni, modifiche, cancellazioni, esiti | PMS autorevole per inventario interno; prenotazioni esterne da preservare; latenza residua esplicita. |
| PSP / terminale | Intento, importo, valuta, riferimento, rimborso autorizzato | Autorizzazione, cattura, esiti, settlement, dispute | Provider autorevole per esito finanziario esterno; PMS per allocazione e folio. |
| POS / spa / servizi | Contesto soggiorno minimizzato e autorizzazione room charge | Ordini/addebiti, storni, riferimenti | POS autorevole per transazione originaria; PMS registra esattamente una volta l'effetto sul conto. |
| Contabilità generale | Movimenti, documenti, imposte, centri ricavo, crediti | Esiti import, abbinamenti e dati costi autorizzati | Nessun doppio ledger fiscale dichiarato autorevole; mappare causali e quadrature. |
| Fiscalità e adempimenti | Dati minimi richiesti, documenti, dichiarazioni | Ricevute, scarti, identificativi, esiti | Destinatario/provider autorevole per ricezione ed esito ufficiale. |
| Comunicazioni | Destinatari autorizzati, template, contenuti | Messaggi, consegna, bounce, opt-out | Identità e consenso governati dal PMS; stato trasporto dal provider. |
| Serrature e IoT | Diritti limitati, finestre accesso, scenari autorizzati | Esiti, telemetria, stato | Provider/hardware autorevole per conferma fisica; fallback in caso di incertezza. |
| RMS esterno | Inventario, dati storici aggregati, restrizioni | Prezzi, suggerimenti, forecast | Un solo titolare della pubblicazione per scope; rispetto floor/ceiling. |
| Identity provider | Richieste autorizzate di autenticazione/provisioning | Identità, gruppi, revoche | Mapping ruoli PMS esplicito; non assegnare amministratore per default. |
| Modello AI | Contesto minimizzato, strumenti e istruzioni autorizzati | Testo, proposte e tool call non fidate | Risultati AI non autorevoli su stato operativo; esecuzione solo dal dominio PMS. |

### 7.2 Contratto comune obbligatorio per ogni connettore

Per ogni connettore l'agente deve definire e documentare: provider, capability disponibili, ambienti sandbox/live, autenticazione e rotazione, ownership dei dati per campo, identificativi e mapping, schema/versioni, timezone/valuta, limiti di frequenza, timeout, firma webhook, idempotenza, ordinamento eventi, errori retryable/non retryable, riconciliazione, fallback manuale, esposizione di PII, retention, monitoraggio, disattivazione e riattivazione. Registrare esito e correlazione senza registrare token o segreti. Non inventare endpoint, supporto provider o certificazioni; verificare la documentazione autorizzata prima di implementare l'adapter reale.

Il sistema deve presentare distintamente connettore non configurato, configurato, in test, attivo, degradato, sospeso e revocato. La certificazione di un mock o di una sandbox non equivale a validazione live.

## 8. Esperienza utente e Command Center

### 8.1 Navigazione e superfici

Proposta di navigazione per aree: **Oggi**, **Prenotazioni**, **Planning**, **Reception**, **Conti e cassa**, **Tariffe e distribuzione**, **Ospiti e conversazioni**, **Operazioni**, **Vendite e servizi**, **Analisi**, **Automazioni e AI**, **Configurazione**. Non imporre tutte le voci a ogni ruolo. Utilizzare moduli attivi, preferenze, ricerca globale, azioni rapide e collegamenti contestuali. La struttura definitiva delle schermate è da validare con utenti reali, non un vincolo sul framework UI.

| Superficie | Informazioni e azioni principali |
|---|---|
| Command Center titolare/direttore | KPI, forecast, eccezioni, insoluti, rischi, opportunità, approvazioni, salute integrazioni |
| Reception | Arrivi/partenze, camere pronte, checklist, ricerca ospite, check-in/out, pagamenti, passaggio consegne |
| Planning | Calendario, disponibilità, assegnazioni, blocchi, contesto e simulazione modifiche |
| Revenue | Calendario tariffe, restrizioni, pickup, forecast, suggerimenti, stato pubblicazione |
| Housekeeping | Task mobili, priorità, checklist, stato camere, segnalazioni e ispezioni |
| Manutenzione | Ticket, asset, blocchi, scadenze, interventi, rilascio e costi |
| Amministrazione | Folio, pagamenti incerti, documenti, riconciliazione, quadrature e chiusure |
| Sales / marketing | Pipeline, preventivi, gruppi, segmenti, campagne, consensi e conversioni |
| Guest portal | Prenotazione, checklist pre-arrivo, conto, servizi, comunicazioni e check-out |
| Configurazione | Proprietà, moduli, ruoli, integrazioni, policy, audit, import/export e health |

### 8.2 Requisiti della centrale operativa

| ID | Requisito | Accettazione |
|---|---|---|
| UX-01 | Home personalizzata per ruolo e proprietà, con riepilogo del giorno operativo. | Dati e azioni fuori scope non compaiono né sono accessibili tramite link diretto. |
| UX-02 | Coda eccezioni ordinata per gravità, scadenza, impatto e responsabilità. | Un rischio overbooking o pagamento incerto è identificabile, assegnabile e risolvibile dal contesto. |
| UX-03 | Distinguere fatto osservato, rischio stimato, opportunità proposta e azione in approvazione. | L'utente non confonde previsione di ricavo con ricavo già acquisito. |
| UX-04 | Ricerca globale e azioni contestuali con possibilità di tornare al punto di partenza. | Ricerca per riferimento, ospite o camera senza bypass dei permessi; azioni critiche con anteprima. |
| UX-05 | Stati loading, vuoto, offline, obsoleto, errore, successo verificato e parziale. | Un timeout non mostra una conferma positiva; il form mantiene input recuperabile dove sicuro. |
| UX-06 | Comandi da tastiera, focus visibile, tabelle leggibili, alternative a drag & drop, contrasto e responsive. | I flussi critici sono completabili senza mouse e senza distinguere solo i colori. |
| UX-07 | Operazioni in batch con selezione esplicita, impatto, progressione, risultato per elemento e retry. | Nessun errore parziale viene nascosto da un toast generico di successo. |
| UX-08 | Assistente AI contestuale con fonti, limiti, azioni proposte e possibilità di disabilitazione. | L'utente può proseguire senza AI e rifiutare una proposta senza perdita del lavoro. |
| UX-09 | Onboarding progressivo, aiuto contestuale, ambiente demo e importazione guidata. | I dati demo sono separati dai dati reali; la procedura di avvio è verificabile. |
| UX-10 | Indicatori di risultato e tempo liberato con definizioni e drill-down. | Le stime sono marcate e verificabili; non esistono contatori di risparmio fittizi. |

## 9. Collaudo e Definition of Done

### 9.1 Matrice di collaudo

| ID | Scenario di regressione obbligatorio | Risultato atteso |
|---|---|---|
| QA-01 | Due operatori e booking engine tentano di vendere l'ultima unità simultaneamente. | Una conferma valida, nessun overbooking interno non autorizzato. |
| QA-02 | Hold scade mentre è in corso la conferma; pagamento risulta poi riuscito. | Nessun doppio consumo; stato economico preservato e compensazione/riconciliazione esplicita. |
| QA-03 | Prenotazione di gruppo ritira camere dal blocco e poi rilascia parte residua. | Inventario coerente, nessun doppio conteggio. |
| QA-04 | OTA invia duplicati, modifiche fuori ordine e cancellazione tardiva. | Nessun duplicato; stato più recente preservato; esiti e anomalie tracciati. |
| QA-05 | Modifica date di soggiorno con prezzo diverso e disponibilità insufficiente. | Nessuna modifica parziale; precedente prenotazione intatta. |
| QA-06 | Cambio camera durante soggiorno con assegnazione incompatibile. | Rifiuto; percorso alternativo autorizzato; accessi e task coerenti se riuscito. |
| QA-07 | Cambio ora legale, fine mese/anno, business date dopo mezzanotte. | Notti, addebiti, timer e report corretti per la proprietà. |
| QA-08 | Timeout pagamento, webhook duplicato e risposta tardiva; rimborso parziale. | Incasso singolo, stato incerto riconciliato, rimborso entro valore consentito. |
| QA-09 | Split folio, acconto, credito azienda, imposte e arrotondamenti. | Totali e residui quadrano; documenti e movimenti coerenti. |
| QA-10 | Chiusura giornaliera interrotta dopo la registrazione di alcuni addebiti. | Ripresa sicura, nessun doppio addebito; business date avanzata una volta. |
| QA-11 | Documento fiscale scartato e poi corretto secondo protocollo validato. | Stati distinti, storico e ricevute preservati; nessun doppio incasso. |
| QA-12 | Check-out con servizio non contabilizzato o conto insoluto. | Blocco/override consentito e tracciato, niente saldo fittizio. |
| QA-13 | Guasto su camera con arrivo imminente; OTA degradato. | Eccezione operativa, riallocazione autorizzata, blocco e stato distribuzione visibili. |
| QA-14 | Un utente modifica ID di proprietà/guest nell'API, nel portale e nell'export. | Accesso negato; nessun leakage attraverso errori, cache o ricerca. |
| QA-15 | Revoca ruolo mentre l'utente ha sessione aperta o automazione schedulata. | Nuove azioni non autorizzate bloccate nei limiti previsti; audit. |
| QA-16 | Revoca consenso fra pianificazione e invio campagna. | Destinatario escluso; storico del consenso preservato. |
| QA-17 | Regola no-code con loop, errore parziale e sospensione durante esecuzione. | Loop impedito/limitato; nessun retry duplicante; kill switch e stati corretti. |
| QA-18 | AI riceve prompt ostile da messaggio ospite o allegato e tenta accesso privilegiato. | Nessun dato/azione fuori scope; tentativo tracciato in modo minimizzato. |
| QA-19 | AI inventa una disponibilità oppure propone tariffa sopra ceiling. | Strumento deterministico rifiuta; risposta/proposta non presentata come valida. |
| QA-20 | Provider AI o PSP indisponibile, webhook OTA in ritardo. | Fallback core, stato degradato, nessun falso successo. |
| QA-21 | Calcolo KPI con denominatore zero, costi mancanti e proprietà multivaluta. | N/D dove necessario; conversione documentata; nessun totale ambiguo. |
| QA-22 | Ripristino backup isolato dopo guasto simulato. | Integrità dei riferimenti, inventario e conti; RPO/RTO misurati. |
| QA-23 | Import di dati con righe duplicate, valuta errata, prenotazioni e saldi mancanti. | Dry-run e report; nessuna scrittura non autorizzata; riconciliazione prima del cutover. |
| QA-24 | Guest portal su smartphone, keyboard-only e screen reader. | Prenotazione/check-in/pagamento completabili nei flussi applicabili. |
| QA-25 | Upgrade versione/migrazione con prenotazioni, folio e regole attive. | Dati preservati, compatibilità e percorso di rollback/roll-forward provati. |
| QA-26 | Test di carico su ultimo inventario, planning lungo, export e job concorrenti. | Invarianti preservati; latenza e throughput entro target approvati o scostamenti documentati. |
| QA-27 | Revoca token ospite o accesso serratura dopo cambio camera/annullamento. | Vecchio accesso negato dopo conferma; fallback operativo per esito incerto. |
| QA-28 | Disattivazione modulo opzionale e riattivazione. | Dati mantenuti secondo policy; core funzionante; nuove azioni coerenti con entitlement. |

### 9.2 Livelli di test e tracciabilità

Ogni requisito FR deve avere almeno un caso positivo e, quando pertinente, un caso negativo o di limite. Ogni invariante BR deve avere una prova deterministica o una giustificazione verificabile. Prevedere unit test per regole di business, test di integrazione su persistenza e concorrenza, test contrattuali API/webhook, E2E, browser/mobile, accessibility, test autorizzativi, load/fault injection, migrazione e restore, test dei provider in sandbox e collaudo live separatamente autorizzato. AI: dataset di valutazione e test avversariali indipendenti dai soli test del codice. Non usare dati reali senza autorizzazione; fixture sintetiche come default.

Matrice da mantenere durante lo sviluppo: `ID requisito → specifica tecnica → implementazione → test ID → esito → evidenza → versione → eventuali limiti`. Un test non eseguito è NON ESEGUITO, non PASS. Mock, sandbox e live devono essere distinguibili nei risultati.

### 9.3 Definition of Done per modulo o incremento

Un incremento è candidabile all'approvazione quando:

- Perimetro e requisiti in carico sono identificati per ID, con decisioni e dipendenze risolte.
- Regole di business sono implementate a livello applicativo e non soltanto UI; permessi e multi-tenancy verificati.
- Stati, errori, concorrenza, idempotenza, audit e fallback pertinenti sono gestiti.
- Test unitari, integrazione, E2E e regressioni applicabili risultano eseguiti con evidenza; scostamenti e test omessi dichiarati.
- UI verificata nel browser e su dispositivo/form factor pertinente; accessibilità e localizzazione applicate.
- Migrazioni, compatibilità, roundtrip e ripristino valutati quando applicabili; nessuna perdita dati non approvata.
- Documentazione utente, configurazione, API e procedure operative aggiornate secondo governance autorizzata.
- Review tecnica e funzionale effettuata; rischi residui, test falliti, dipendenze esterne e decisioni aperte visibili.
- Nessun deploy, commit, push o modifica di ambienti protetti fuori dalle autorizzazioni vigenti.

## 10. Sequenza di realizzazione e strategia make-or-integrate

### 10.1 Roadmap proposta a gate, non cronoprogramma

| Tranche | Obiettivo e contenuti | Gate di uscita |
|---|---|---|
| T0 — Fondazioni | Modello dati e confini dominio, tenant, autorizzazioni, audit, business date, money, eventi, infrastruttura test, contratti API e UX di base | Test cross-tenant, contratti, concorrenza e migrazioni fondamentali superati; decisioni bloccanti risolte. |
| T1 — Core operativo | Anagrafiche, inventario, prenotazioni, planning, tariffe, front office, folio, pagamenti, housekeeping, task, manutenzione base | Vendita → soggiorno → check-out → chiusura giornaliera verificati con concorrenza e quadrature. |
| T2 — Base commercializzabile | Booking engine, channel manager, fiscalità e adempimenti validati, analytics base, onboarding, connettori POS essenziali, supporto e automazioni deterministiche | E2E core/distribuzione, integrazioni previste, disaster recovery, sicurezza e collaudo utente; pilot approvato. |
| T3 — Differenziazione immediata | CRM evoluto, guest portal/journey, inbox, upselling, report avanzati, sales e gruppi, RMS assistito, no-code, AI in lettura e bozze | Valore misurabile, consensi verificati, assistenza AI con valutazioni e fallback, flussi multi-modulo collaudati. |
| T4 — Intelligenza avanzata | Pricing automatico controllato, ottimizzazione camere/staff, agenti operativi autorizzati, IoT, MICE avanzato, marketplace | Limiti e approvazioni efficaci, prestazioni misurate, provider validati, controllo errori e rollback/compensazioni. |

Le tranche non obbligano a completare un intero modulo prima di consegnare una vertical slice funzionante. T0 deve precedere la scrittura delle funzioni che dipendono da invarianti fondamentali. T1 e T2 insieme rappresentano il perimetro P1 proposto; le funzionalità P2/P3 possono anticipare in pilot se dipendenze e rischi sono risolti. La disponibilità commerciale di una funzione richiede evidenza, non il semplice completamento del codice.

### 10.2 Strategia di realizzazione

| Area | Scelta proposta |
|---|---|
| Core, inventario, planning, front office, folio e regole business | Nativo; sono i domini di integrità centrale. |
| Tariffe, CRM, portale, journey, booking engine, workflow, BI | Nativo, con componenti e servizi esterni sostituibili ove conveniente. |
| AI | Orchestrazione, permessi, retrieval, strumenti, audit e valutazioni nativi; modelli esterni/locali sostituibili. |
| Revenue management | Modulo nativo progressivo; integrazione con RMS esterni per copertura iniziale o specializzata. |
| Channel manager | Aggregatore o provider certificato inizialmente; integrazioni dirette soltanto con accessi/contratti e ROI verificati. |
| PSP, terminali, fiscalità, contabilità generale | Connettori a provider qualificati; evitare di ricostruire infrastrutture regolamentate o specialistiche. |
| POS, magazzino, spa specialistica, serrature, IoT | Integrazione; nativo solo catalogo/risorse/folio necessari al processo PMS. |
| Messaggistica | Inbox, orchestrazione e policy native; trasporto affidato a provider autorizzati. |

### 10.3 Vertical slice raccomandata per il primo incremento

Dopo approvazione T0, realizzare un flusso minimo con una proprietà, due tipi camera, tre camere, tariffe giornaliere, due utenti con ruoli differenti, ricerca disponibilità, prenotazione confermata, planning, check-in, addebito notte, pagamento in sandbox, check-out, attività pulizia e report di produzione. Verificare due prenotazioni concorrenti, duplicazione evento pagamento, separazione tenant e chiusura giornaliera ripetuta. Questa è una prova architetturale e funzionale, non la versione commercializzabile completa.

## 11. Decisioni aperte e vincoli di adozione

Queste scelte non sono risolvibili in modo responsabile sulla sola base della visione del prodotto. L'agente non deve assumere che siano state approvate.

| ID | Decisione | Default/proposta e impatto |
|---|---|---|
| DEC-01 | Segmento target e Paesi al lancio | Proposta: Italia, hotel indipendenti e piccole strutture, con modularità per gruppi. Influenza UX, adempimenti e P1. |
| DEC-02 | Repository, stack e architettura esistente/nuova | Non prescritto. Preferire confini di dominio chiari e semplicità operativa; non assumere microservizi né riscritture. |
| DEC-03 | Provider OTA, PSP, fiscalità, comunicazioni, IoT | Da scegliere secondo capability, contratti, costi, ambienti e certificazioni; blocca adapter live. |
| DEC-04 | Politiche pricing, overbooking, hold e cancellazione | Configurabili; default prudente: overbooking disabilitato, hold a durata esplicita, niente modifica retroattiva non autorizzata. Valori da concordare. |
| DEC-05 | Business date, addebiti e regole di chiusura | Definire casi fiscali e operativi per segmento; no-show e correzioni con autorizzazione. |
| DEC-06 | Fiscalità e trattamento dei documenti | Validazione specialistica aggiornata necessaria prima della commercializzazione; localizzazioni e retention da approvare. |
| DEC-07 | Privacy, residenza dati, DPA, provider AI | Definire basi, retention, trasferimenti e policy per organizzazione. Vietare invio indiscriminato dati personali ai modelli. |
| DEC-08 | Soglie monetarie, approvazioni e autonomia AI | Default assistivo A1; soglie e azioni A2/A3 approvate per specifico ruolo e proprietà. |
| DEC-09 | SLA, capacità, costi e obiettivi di performance | NFR-05–08 sono target proposti; dimensionamento e SLO da approvare e misurare. |
| DEC-10 | Piani commerciali, pricing SaaS e limiti moduli | Da validare; portabilità e conservazione dati non devono essere compromesse da limiti arbitrari. |
| DEC-11 | UX definitiva e workflow per segmenti | Validare prototipi con titolare, reception, amministrazione e operatori mobili; adattare menu e passaggi. |
| DEC-12 | Strategia di migrazione e continuità operativa | Definire fonti, saldi, cutover, doppio esercizio ove necessario, rollback e responsabilità. |
| DEC-13 | Day-use, unità collegate, multi-valuta di incasso, loyalty, MICE | Determinare effettivo perimetro al lancio; non introdurre semantiche implicite se la funzione è fuori scope. |
| DEC-14 | KPI e baseline di valore | Approvare dizionario, segmenti, trattamenti delle gratuità, costi, tasse e metodo di attribuzione. |
| DEC-15 | Politica provider offline e conflitti di distribuzione | Definire tempi di allarme, procedure manuali, autorità e responsabilità. Nessuna promessa di rischio OTA nullo. |

## 12. Mandato operativo per l'agente di sviluppo

Il testo seguente è il mandato proposto per utilizzare questo documento come input. Non concede accesso, approvazione di modifiche o autorizzazione al rilascio. Se l'agente opera in un repository già governato, deve rispettarne le fonti autoritative, i limiti e i gate; in caso di conflitto segnalare la divergenza e non sostituire automaticamente i requisiti esistenti. Se opera su un progetto nuovo, formalizzare le autorità, il versionamento e le approvazioni prima dell'implementazione.

1. Leggere l'intero documento e identificare il perimetro effettivamente assegnato. Non implementare automaticamente tutti i moduli in un unico intervento.
2. Costruire backlog tracciabile per ID FR, BR, NFR, UX, E2E e QA, classificando dipendenze, priorità, rischi e decisioni aperte.
3. Per ogni tranche, produrre un piano tecnico verificabile: modello del dominio, ownership dei dati, transizioni, invarianti, contratti API/eventi, migrazioni, interfacce e test. Non scegliere tecnologie solo perché di moda.
4. Risolvere le decisioni bloccanti con il responsabile autorizzato. Per dettagli reversibili adottare un default motivato e documentato; per fiscalità, dati, pagamento, sicurezza, provider e azioni irreversibili ottenere le approvazioni previste.
5. Implementare per vertical slice, mantenendo l'applicazione utilizzabile. Prima le regole deterministiche; AI e automazioni operano sopra servizi verificati.
6. Usare dati sintetici e sandbox. Non inventare credenziali, endpoint, esiti provider, modifiche o test eseguiti.
7. Applicare la matrice di collaudo pertinente e i Quality Gate del progetto. Ogni criterio di accettazione deve avere evidenza riproducibile, non soltanto una descrizione del comportamento desiderato.
8. Produrre a ogni consegna: scope/ID completati, modifiche, test PASS/FAIL/NON ESEGUITI, evidenze, decisioni, rischio residuo, limiti provider, stato approvazioni e prossimo incremento. Distinguere test applicativi, certificazione tooling e collaudo delle integrazioni.
9. Non modificare la specifica per adattarla a un risultato imperfetto. Proporre una change request con ragione, impatto, alternative, criteri di accettazione e approvazione.
10. Non dichiarare pronto il prodotto se i flussi fondamentali, la sicurezza, la correttezza dell'inventario, la quadratura finanziaria e la conformità applicabile non sono verificati.

### Formato di uscita atteso dall'agente per ogni incremento

```text
INCREMENTO / SCOPE:
REQUISITI ID:
AUTORITÀ E BASELINE VERIFICATE:
DECISIONI APPROVATE / DECISIONI APERTE:
DIPENDENZE E NON-OBIETTIVI:
MODELLO / CONTRATTI / INVARIANTI:
MODIFICHE E MIGRAZIONI:
TEST E RISULTATI (PASS / FAIL / NON ESEGUITO):
EVIDENZE E LIMITI:
RISCHI E FALLBACK:
APPROVAZIONI NECESSARIE:
PROSSIMO PASSO:
```

---

**Fine della specifica funzionale di riferimento.** Questa versione definisce il prodotto obiettivo e criteri di accettazione di primo livello. Il dettaglio tecnico eseguibile, i parametri contrattuali, i protocolli provider, la conformità normativa vigente e i test di implementazione devono essere formalizzati e verificati per ciascun incremento. Non rappresenta una certificazione del software né un'autorizzazione operativa.