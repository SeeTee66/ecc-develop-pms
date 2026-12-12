# Migrazione da PMS legacy (X.4, E2E-15)

La catena di onboarding della specifica è: **configurazione → import dry-run → mapping →
riconciliazione → test integrazioni → approvazione cutover → attivazione**. Questo documento
descrive ciò che è implementato oggi, il contratto di esportazione richiesto e ciò che resta
bloccato da un input esterno.

## Stato

| Fase E2E-15 | Stato | Dove |
|---|---|---|
| Configurazione proprietà | implementata (tenant, camere, tariffe) | `/onboarding` |
| Import **dry-run** | implementata: analisi in sola lettura, nessuna scrittura | `POST /migration/dry-runs`, UI `/migration` |
| Mapping | implementato come contratto esplicito (`resmart.legacy-export/1`): un adattatore traduce i codici legacy nell’envelope | questo documento |
| Riconciliazione | implementata: crediti e incassi dichiarati vs righe esportate | campo `reconciliation` del run |
| Approvazione cutover | implementata: rifiutata se esiste una sola differenza bloccante, auditata | `POST /migration/runs/:id/approve` |
| Applicazione — APPLY (scritture reali) | **implementata**: scrive solo i run approvati e solo il payload il cui sha256 coincide con quello riconciliato; provata su export sintetici | `POST /migration/runs/:id/apply`, UI `/migration` |

La strategia di cutover è già decisa: **big bang in finestra notturna**, vecchio sistema spento
(DEC-23). L’approvazione registrata dal PMS è il gate che autorizza quella finestra; non scrive
dati.

## Contratto di esportazione — `resmart.legacy-export/1`

L’esportazione è un singolo documento JSON. Gli importi sono **interi in unità minime** (centesimi),
le date sono `YYYY-MM-DD` locali della proprietà.

```json
{
  "format": "resmart.legacy-export/1",
  "property": { "name": "Hotel Esempio", "timezone": "Europe/Rome", "currency": "EUR" },
  "rooms": [{ "code": "101", "name": "Doppia 101", "baseRateMinor": 9000 }],
  "ratePlans": [
    { "code": "BAR", "roomCode": null, "name": "Standard", "amountMinor": 9000,
      "validFrom": "2026-01-01", "validTo": "2026-12-31", "daysOfWeek": [1, 2, 3, 4, 5] }
  ],
  "guests": [
    { "code": "G1", "firstName": "Mario", "lastName": "Rossi", "email": "m@example.test",
      "phone": null, "marketingConsent": false }
  ],
  "reservations": [
    { "code": "R1", "roomCode": "101", "guestCode": "G1", "guestName": "Mario Rossi",
      "checkIn": "2026-12-20", "checkOut": "2026-12-22", "state": "confirmed",
      "totalMinor": 18000, "currency": "EUR",
      "nightly": [{ "date": "2026-12-20", "amountMinor": 9000 },
                   { "date": "2026-12-21", "amountMinor": 9000 }] }
  ],
  "openBalances": [{ "reservationCode": "R1", "balanceMinor": 5000 }],
  "payments": [{ "reservationCode": "R1", "amountMinor": 13000 }],
  "totals": { "receivableMinor": 5000, "paymentsMinor": 13000 }
}
```

Campi obbligatori: `format`, `property`, `rooms`, `guests`, `reservations`, `totals`.
`ratePlans`, `openBalances` e `payments` possono essere omessi (default lista vuota).
`property.timezone` deve essere un identificativo IANA e `state` uno degli stati della specifica
(`provisional`, `confirmed`, `cancelled`, `no_show`, `completed`).

### Perché il dettaglio notturno è obbligatorio

BR-07 richiede che il prezzo acquisito sia ricostruibile notte per notte e che i cambi di listino
non lo alterino retroattivamente. Un import che porta solo il totale della prenotazione non è in
grado di riprodurre il contratto che sostituisce: viene rifiutato (`NIGHTLY_GAP`,
`NIGHTLY_TOTAL_MISMATCH`).

## Controlli del dry run

### Bloccanti (impediscono l’approvazione)

| Codice | Significato |
|---|---|
| `PROPERTY_CURRENCY_MISMATCH` | la valuta dell’export non è quella della proprietà |
| `CURRENCY_MISMATCH` | una prenotazione è in valuta diversa da quella della proprietà |
| `DUPLICATE_ROOM_CODE`, `DUPLICATE_GUEST_CODE`, `DUPLICATE_RESERVATION_CODE`, `DUPLICATE_RATE_PLAN_CODE` | codice legacy ripetuto: la mappa codici non è affidabile |
| `UNKNOWN_ROOM_REF`, `UNKNOWN_GUEST_REF`, `UNKNOWN_RESERVATION_REF` | riferimento a un’entità assente dall’export |
| `INVALID_DATE_RANGE` | partenza non successiva all’arrivo, oppure piano tariffario che finisce prima di iniziare |
| `NIGHTLY_GAP`, `NIGHTLY_DUPLICATE`, `NIGHTLY_TOTAL_MISMATCH` | il dettaglio notturno non copre il soggiorno o non somma al totale dichiarato |
| `OVERLAPPING_RESERVATIONS` | due prenotazioni importate occupano la stessa camera su notti sovrapposte (violerebbe BR-06) |
| `EXISTING_RESERVATION_CONFLICT` | la prenotazione importata si sovrappone a una prenotazione **già venduta** nella proprietà (doppia vendita) |
| `RECEIVABLE_MISMATCH`, `PAYMENTS_MISMATCH` | i totali dichiarati dal vecchio sistema non coincidono con la somma delle righe |

### Avvisi (non bloccano)

| Codice | Significato |
|---|---|
| `PROPERTY_TIMEZONE_MISMATCH` | il fuso dell’export differisce da quello della proprietà: verificare che le date locali siano state esportate nel fuso della struttura |
| `DUPLICATE_GUEST_EMAIL` | la stessa email compare su più ospiti; il target tiene un ospite per email |

La riconciliazione economica è riportata nel run come `declared*`, `computed*`,
`*DifferenceMinor` e `matched`. `matched = false` implica sempre almeno un bloccante.

## API

| Metodo | Percorso | Permesso | Note |
|---|---|---|---|
| POST | `/migration/dry-runs` | `migration.manage` | body `{ sourceLabel, envelope }`; 201 con il run, 422 se l’envelope non rispetta il contratto |
| GET | `/migration/runs` | `migration.read` | ultimi 50 run della proprietà |
| GET | `/migration/runs/:id` | `migration.read` | 404 se il run è di un’altra proprietà |
| POST | `/migration/runs/:id/approve` | `migration.manage` | body `{ note }`; 409 `MIGRATION_BLOCKED` se esistono bloccanti, 409 `MIGRATION_ALREADY_APPROVED` se già approvato, 409 `MIGRATION_ALREADY_APPLIED` se già applicato |
| POST | `/migration/runs/:id/apply` | `migration.manage` | body `{ envelope, note }`; 409 `MIGRATION_NOT_APPROVED`, `MIGRATION_PAYLOAD_MISMATCH`, `MIGRATION_ALREADY_APPLIED`, `MIGRATION_BLOCKED`; 201 con i conteggi applicati |

Ogni dry run e ogni approvazione scrivono una voce di audit (`migration.dry_run`,
`migration.cutover_approved`) con attore e motivo. I run sono isolati per tenant dalla RLS
(`0030_migration_runs`).

## Fase di applicazione — APPLY (X.4b)

L’applicazione **scrive** l’export approvato nella proprietà. È vincolata a quattro condizioni
verificate nella stessa transazione:

1. il run esiste ed è nello stato `approved` (altrimenti 409 `MIGRATION_NOT_APPROVED`);
2. non è già stato applicato (409 `MIGRATION_ALREADY_APPLIED`; anche la riapprovazione di un run
   applicato è rifiutata);
3. l’esportazione presentata ora ha lo **stesso sha256** registrato dal dry run
   (409 `MIGRATION_PAYLOAD_MISMATCH`): il payload non viene ricaricato da storage, quindi i dati
   scritti sono esattamente quelli riconciliati e approvati;
4. l’analisi viene **rieseguita** sul target corrente: una notte venduta tra approvazione e
   applicazione blocca l’import (409 `MIGRATION_BLOCKED`) invece di sovrascriverla.

Tutte le scritture avvengono in un’unica transazione: un cutover parziale è impossibile.

### Cosa scrive

| Entità | Regola |
|---|---|
| Camere | riconciliate per **nome** (il target non ha il codice legacy): se esiste già una camera con lo stesso nome viene riusata, altrimenti creata con tariffa base e valuta della proprietà; una camera riusata **non** viene riprezzata |
| Ospiti | riconciliati per **email** (il target tiene un ospite per email): email già presente ⇒ record riusato, altrimenti creato; il consenso marketing dichiarato dal vecchio sistema è registrato con `consentSource = 'legacy_import'` e va ri-validato prima dell’uso |
| Prenotazioni | create con stato, date, totale dichiarato, `subtotalMinor` = somma delle notti, valuta e `pricedAt` di importazione |
| Notti | una riga `reservation_rate_nights` per notte (BR-07): lo snapshot è quello esportato, non un ricalcolo |
| Soggiorni | creati solo per prenotazioni `provisional`/`confirmed` (`awaiting`) e `completed` (`finished`); cancellate e no-show restano storia commerciale |
| Casse | per ogni saldo aperto su una prenotazione con soggiorno: una cassa `open` e un movimento `charge` `manual` con descrizione che cita il run, pari al saldo dichiarato |
| Pagamenti | **non** riprodotti: sono evidenza di riconciliazione, non ricevute (perimetro non fiscale, DEC-06) |
| Saldi senza soggiorno | non scritti, contati in `openingBalancesSkipped` |

Il run registra `appliedBy`, `appliedAt`, `applyNote` e `appliedCounts` (camere create/riusate,
ospiti creati/riusati, prenotazioni, notti, soggiorni, casse, saldo iniziale, saldi scartati) e
scrive l’audit `migration.applied`.

## Cosa manca per completare X.4 (X.4c)

1. **Campione reale di export** (formato, campi, volumi) e **mappa codici** del PMS legacy. Oggi il
   contratto `resmart.legacy-export/1` è definito dal PMS: serve un adattatore che traduca l’export
   reale in questo documento. Senza il campione l’adattatore sarebbe scritto a intuito.
2. **Prova in finestra reale**: APPLY è implementata e coperta da test su export sintetici
   (`migration-apply.spec.ts`, 5 integrazione + E2E), ma non è mai stata eseguita su volumi reali né
   su un export del vecchio gestionale. Serve la finestra notturna autorizzata (DEC-23) con il
   referente del sistema legacy e la verifica delle vendite avvenute dopo il cutover.

Entrambi i punti richiedono un input del Product Owner (campione e autorizzazione alla finestra):
sono tracciati come **X.4c** nel backlog. X.4b (fase di applicazione) è consegnata.

Le email degli ospiti sono validate come indirizzi reali: un dominio sintetico (per esempio
`ospite@hotel.e2e`) viene rifiutato con 422, mentre `example.test` è accettato.
