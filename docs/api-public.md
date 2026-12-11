# RESMART PMS — API pubblica e webhook (T4.2)

**Requisiti:** FR-25-04 (API versionata, autenticazione, scope, paginazione, idempotenza, errori strutturati, documentazione) e FR-25-05 (webhook firmati, registrazione endpoint, eventi, replay e retry controllati).
**Stato:** implementato e coperto da test di integrazione e E2E. Le integrazioni live con provider esterni non sono eseguite (nessuna credenziale); questa API espone il PMS a client scelti dall'hotel.

## Autenticazione

Le chiavi si creano dalla console **Integrazioni** (`/integrations`) o via `POST /integrations/api-keys`. La chiave completa è mostrata una sola volta; il server conserva solo SHA-256 e un prefisso. Formato: `rsk_<tenantId>_<random>`.

```http
GET /v1/rooms
X-Api-Key: rsk_...
```

È accettato anche `Authorization: ApiKey rsk_...`. Ogni richiesta rilegge la chiave: la revoca ha effetto immediato (401 `API_KEY_INVALID`).

### Scope

| Scope | Consente |
|---|---|
| `rooms:read` | `GET /v1/rooms` |
| `reservations:read` | `GET /v1/reservations` |
| `reservations:write` | `POST /v1/reservations` |
| `availability:read` | `GET /v1/availability` |

Uno scope mancante produce 403 `API_SCOPE_DENIED`; la chiave non può mai leggere un altro tenant (RLS PostgreSQL per richiesta).

### Quota per chiave

Ogni chiave ha una finestra fissa di 60 s, default **600 richieste/minuto** (`API_KEY_RATE_LIMIT_PER_MINUTE`). Ogni risposta autorizzata porta `x-ratelimit-limit`, `x-ratelimit-remaining` e `x-ratelimit-reset` (epoch); al superamento la risposta è `429` con `code: API_RATE_LIMITED` e header `Retry-After`. Le chiamate rifiutate per chiave assente/malformata/revocata (401) o per scope insufficiente (403) **non** consumano quota, così il client non perde budget mentre corregge chiave o scope. Il contatore è in memoria e quindi per istanza: in un deployment multi-istanza va spostato su uno store condiviso (rischio residuo in `docs/security-review.md` §5).

## Endpoint

| Metodo | Percorso | Note |
|---|---|---|
| GET | `/v1/rooms?page=1&limit=25` | Camere con tariffa base e stato tecnico. `limit` 1–100. |
| GET | `/v1/reservations?page=1&limit=25` | Prenotazioni ordinate dalla più recente. |
| POST | `/v1/reservations` | Crea una prenotazione `provisional`. Richiede `Idempotency-Key`. |
| GET | `/v1/availability?from=YYYY-MM-DD&to=YYYY-MM-DD[&roomId=uuid]` | Vendibilità per camera nella finestra. |

### Paginazione

Le collezioni rispondono con `{ data, page, limit, total, hasMore }`. `page` parte da 1; valori fuori range sono normalizzati (page ≥ 1, limit 1–100).

### Idempotenza delle scritture

`POST /v1/reservations` richiede l'header `Idempotency-Key` (8–200 caratteri). Comportamento:

- prima richiesta: esegue la vendita e salva la risposta;
- stessa chiave + stesso payload: restituisce **la stessa** prenotazione, senza un secondo evento outbox;
- stessa chiave + payload diverso: 409 `IDEMPOTENCY_CONFLICT`;
- richiesta ancora in corso: 409 `IDEMPOTENCY_IN_PROGRESS`;
- header assente o troppo corto: 422 `VALIDATION`.

### Errori

Envelope unico: `{ "code": "...", "message": "..." }` con stato HTTP coerente (401, 403, 409, 422, 500). I codici sono stabili e pensati per il client; `message` è diagnostica, non un contratto.

### Versionamento

Il prefisso `/v1` è parte del contratto. Una modifica incompatibile richiede una nuova versione (`/v2`) e un periodo di coesistenza; non si modificano semantiche esistenti in place.

## Webhook in uscita

### Registrazione

`POST /integrations/webhooks` con `{ url, description?, events[] }`. Eventi ammessi: `reservation.created`, `reservation.confirmed`, `reservation.cancelled`, `reservation.no_show`, `reservation.completed`, `stay.created`, `stay.in_house`, `stay.finished`, `payment.succeeded`, `business_date.closed`. URL duplicato per tenant ⇒ 409 `ENDPOINT_EXISTS`; evento sconosciuto ⇒ 422.

Il segreto di firma (`whsec_...`) è mostrato alla creazione/rotazione e conservato cifrato (AES-256-GCM). La rotazione (`POST /integrations/webhooks/:id/rotate-secret`) invalida immediatamente il segreto precedente.

### Firma

Header `X-Resmart-Signature: t=<unix>,v1=<hex>`; il digest è `HMAC-SHA256(secret, "<t>.<raw body>")`. Il corpo è JSON:

```json
{ "id": "<delivery>", "type": "reservation.created", "eventId": 42, "aggregateId": "<reservation>", "createdAt": "...", "data": { "...": "..." } }
```

Verifica lato ricevitore (Node.js):

```js
const [t, v1] = header.split(',').map((p) => p.split('=')[1]);
const expected = crypto.createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex');
if (!crypto.timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(v1, 'hex'))) reject();
```

Il ricevitore deve usare il **corpo grezzo** (non un oggetto riserializzato) e può rifiutare timestamp troppo vecchi secondo la propria policy.

### Consegna, retry e replay

- Successo: qualsiasi 2xx ⇒ `delivered`.
- `408`, `429`, `5xx`, timeout (10 s) o errore di rete ⇒ `pending`, retry con backoff 1 m, 5 m, 30 m, 2 h; massimo 5 tentativi.
- Altri `4xx` ⇒ `failed` permanente (il retry non correggerebbe la richiesta).
- `410` ⇒ `failed` e endpoint disattivato.
- Ogni tentativo aggiorna `attempts`, `responseStatus`, `lastError`, `nextAttemptAt`; il registro è visibile in `GET /integrations/deliveries`.
- `POST /integrations/deliveries/:id/retry` forza un tentativo entro il limite di 5.
- `POST /integrations/deliveries/:id/replay` crea una **nuova** consegna (`replayOf`) e conserva l'originale; rifiutata oltre 30 giorni (`REPLAY_WINDOW_EXPIRED`) o per endpoint disabilitato (`ENDPOINT_DISABLED`).
- Il drain delle consegne avviene con `POST /integrations/webhooks/dispatch` (UI o endpoint) e in automatico con il worker periodico `WebhookDeliveryScheduler`: ogni 60 s (`WEBHOOK_SCHEDULER_INTERVAL_MS`, minimo 5 s) individua i tenant con endpoint attivo o consegna in scadenza e riusa lo stesso percorso di dispatch (enqueue, backoff, log, audit). `WEBHOOK_SCHEDULER=off` spegne il timer (i test invocano il worker in modo deterministico).

## Limiti dichiarati

- Quota per chiave in memoria e per istanza (default 600/min): non è condivisa tra istanze e non esiste una quota separata per tenant oltre alla somma delle sue chiavi.
- Il worker dei webhook è in-process: ogni istanza esegue il proprio ciclo. Il ledger delle consegne è idempotente sull'enqueue, ma due istanze potrebbero tentare la stessa consegna in scadenza (nessun lock distribuito): da chiudere prima di un deployment multi-istanza.
- Non sono stati eseguiti test verso provider reali né verso un ricevitore dell'hotel: la verifica usa un server HTTP loopback.
- Il contenuto degli eventi è minimale e non include dati non necessari (spec §3.3); i segreti non compaiono nei log.
