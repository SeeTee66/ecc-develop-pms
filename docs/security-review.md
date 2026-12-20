# Security review — X.2 (NFR-02, NFR-04, OWASP Top 10)

**Ambito:** API NestJS, web Next.js, schema PostgreSQL/RLS, integrazioni (`/v1`, webhook), export.
**Data:** 11 dicembre 2026, checkout `/opt/data/ecc-develop-pms`.
**Metodo:** revisione del codice reale + audit dipendenze + test di regressione automatici.
**Esito sintetico:** 4 remediation consegnate con test; 2 dipendenze transitive aggiornate; rischi
residui dichiarati sotto, con owner e condizione di chiusura. **Non** è un penetration test né una
certificazione: nessun ambiente reale o dato reale è stato usato.

## 1. Modello di minaccia (sintesi)

| Asset | Minaccia principale | Controllo presente |
|---|---|---|
| Dati ospiti e prenotazioni di tutti i tenant | Lettura cross-tenant, export non autorizzato | RLS fail-closed su ogni tabella, ruolo applicativo senza BYPASSRLS, test QA-14 |
| Credenziali utente | Credential stuffing, brute force | bcrypt, errore a forma costante, **rate limit login (nuovo)** |
| Token di sessione | Furto/riuso, revoca mancante | JWT firmato HS256 12h, cookie httpOnly nella web app; **nessuna revoca** (gap) |
| Chiavi API `/v1` | Abuso, scope escalation | Hash SHA-256 a riposo, scope verificati, revoca immediata, RLS, quota per chiave (429 + `Retry-After`, `x-ratelimit-*`) |
| Segreti webhook | Furto dal DB | AES-256-GCM con chiave derivata da `SECRET_ENCRYPTION_KEY`/`JWT_SECRET` |
| Rete interna / cloud metadata | SSRF via URL webhook | **guard SSRF (nuovo)**: blocca loopback/RFC1918/link-local/metadata, verifica DNS, niente redirect |
| Export CSV | Formula injection verso il commercialista | **neutralizzazione di `= + - @ tab CR` (nuovo)** |
| Pagine operative | Clickjacking, MIME sniffing | **security headers API e web (nuovo)**, `x-powered-by` rimosso |
| Dipendenze | Vulnerabilità note | audit con override patch/minor; major residui dichiarati |

Attori: utenti interni per ruolo, ospite anonimo (booking/portale), integratore con chiave API,
ricevitore webhook scelto dall'hotel. Fuori perimetro: infrastruttura (TLS, firewall, VPS), provider
live, dispositivi degli utenti.

## 2. Remediation consegnate

| # | Finding | Gravità | Correzione | Evidenza |
|---|---|---|---|---|
| 1 | **CSV formula injection**: una descrizione movimento che inizia con `=`/`+`/`-`/`@` veniva scritta tal quale e poteva essere eseguita dal foglio di calcolo del commercialista | Media | `neutraliseFormula` in `reports.service.ts` antepone `'` prima del quoting CSV | `reports.spec.ts` → 4 test PASS, incluso payload `=cmd\|' /C calc'!A0` |
| 2 | **SSRF via webhook**: l'hotel poteva registrare `http://127.0.0.1`, `169.254.169.254` o un host interno e far sondare la rete al server | Alta | `webhook-target.ts`: solo http(s), blocco IPv4/IPv6 privati, risoluzione DNS verificata, `redirect: 'error'`, errore non ritentato; opt-in esplicito `WEBHOOK_ALLOW_PRIVATE_TARGETS=true` per ricevitori on-premise | `security.spec.ts` (4 URL bloccati + classificatore indirizzi) e `integrations.spec.ts` (consegna reale su loopback con opt-in) — PASS |
| 3 | **Nessun rate limit sul login**: brute force/credential stuffing illimitato | Alta | `LoginRateLimiter`: 10 tentativi/5 min per (IP, account) e 50 per IP, 429 + `Retry-After`, reset al successo | `security.spec.ts`: 10 fallimenti → 429, poi login corretto dopo reset — PASS |
| 4 | **Header assenti** su API e web (`x-powered-by`, framing, sniffing) | Bassa | `applySecurityHeaders` (API) e `headers()` in `next.config.ts` (web), `poweredByHeader: false` | `security.spec.ts` (API, 401) + `e2e/security.spec.ts` (web) — PASS |
| 5 | **Dipendenze vulnerabili** | Alta (aggregata) | Override pnpm `multer 2.5.0`, `qs 6.16.1`, `body-parser 1.20.9`, `file-type 21.3.2`; upgrade `drizzle-orm 0.44.7 → 0.45.4` (fix SQL injection nel quoting degli identificatori) | `pnpm audit`: **25 → 7** vulnerabilità; typecheck, unit 81, integrazione 176, E2E 20 verdi dopo l'upgrade |
| 6 | **Nessuna Content-Security-Policy** sulla web app: uno script iniettato avrebbe potuto eseguire | Media | `apps/web/proxy.ts` (proxy Next 16) + `apps/web/lib/csp.ts`: nonce per richiesta, `script-src 'self' 'nonce-…' 'strict-dynamic'`, niente `unsafe-inline`, `default-src 'self'`, `object-src 'none'`, `base-uri`/`form-action 'self'`, `frame-ancestors 'none'`; il renderer timbra il nonce su chunk e payload di flight | `e2e/security.spec.ts`: CSP presente, nonce su ogni `<script>`, rotazione per richiesta, suite E2E 38/38 — PASS |

## 3. Audit dipendenze — stato residuo

Comando: `pnpm audit` (registro npm pubblico, 11/12/2026).

| Pacchetto | Gravità | Naturale | Stato |
|---|---|---|---|
| `tinypool` (via vitest) | **Critica** | solo dev/test, non spedito | **Aperto**: richiede vitest 4 (major). Mitigazione: nessun mock Vitest in produzione, esecuzione test su CI isolata |
| `zod` (<4.6.6) | Alta | runtime, validazione payload | **Aperto**: richiede zod 4 (major, cambia le API). Mitigazione: body limit Express 100 kB di default; input collections hanno `.max()` nei contratti |
| `@nestjs/core` | Moderata | runtime | **Aperto**: richiede Nest 11 (major). Advisory su neutralizzazione di elementi speciali in output; nessun uso di templating server-side |
| `vitest` / `@vitest/mocker` | Moderata | solo dev/test | **Aperto**: stessa major di vitest |

`pnpm audit --audit-level=high` esce **non-zero** finché zod/tinypool non sono aggiornati: non è stato
aggiunto un gate CI bloccante per non certificare un verde falso; il gate va attivato dopo gli upgrade
major pianificati.

## 4. Controlli verificati esistenti (non modificati)

- RLS `ENABLE`+`FORCE` su tutte le tabelle tenant-scoped; il GUC assente restituisce 0 righe (`tenancy.spec.ts`, QA-14).
- Il ruolo applicativo non ha `SELECT *` su `users`/`tenants` (grant di colonna): verificato dai test esistenti.
- `POST /tenants` è disabilitato salvo `ALLOW_TENANT_BOOTSTRAP=true` (default off in produzione).
- Chiavi API confrontate per hash; revoca immediata verificata (`integrations.spec.ts`).
- Webhook firmati HMAC-SHA256 con timestamp; replay limitato a 30 giorni; segreto ruotabile.
- Audit append-only, nessuna superficie di mutazione (`audit.spec.ts`).
- Errori applicativi non restituiscono stack trace al client (`error-filter.ts`).
- Nessun segreto hardcoded nei sorgenti: `JWT_SECRET` obbligatorio all'avvio; provider live leggono env e restano sandbox.

## 5. Rischi residui (aperti, con owner e chiusura)

| Rischio | Gravità | Owner | Condizione di chiusura |
|---|---|---|---|
| Nessun MFA per ruoli privilegiati (NFR-02) | Alta | Product Owner + sviluppo | Decisione di prodotto su TOTP/WebAuthn, poi UI e test |
| JWT non revocabile per 12 h (logout non invalida il token) | Media | sviluppo — **chiuso (T3.15)** | Chiuso: sessioni in `user_sessions`, il token porta `sid` e la guard rilegge la sessione a ogni chiamata; logout e disattivazione revocano subito. Nessun Redis richiesto. Residuo: nessun job di pulizia delle sessioni scadute (pruning al login) |
| Rate limit login in-memory, per istanza | Media | sviluppo/infrastruttura | Contatori su store condiviso quando si scala oltre una réplica API |
| Quota `/v1` in memoria e per istanza; limiter bootstrap in memoria | Bassa | sviluppo — **limiter bootstrap chiuso (X.8)** | Limiter per IP su `POST /tenants` consegnato (`TenantBootstrapRateLimiter`: 10 tentativi/15 min, 429 + `Retry-After`, override `TENANT_BOOTSTRAP_RATE_LIMIT`; test in `tenant.spec.ts`). Residuo: contatori per istanza → store condiviso (Redis) quando si scala oltre una réplica API |
| CSP sulla web app | Media | sviluppo — **chiuso (X.7)** | Chiuso: `apps/web/proxy.ts` + `lib/csp.ts` servono ogni documento con nonce per richiesta e `strict-dynamic`; `e2e/security.spec.ts` verifica header, nonce su tutti gli script e rotazione (38 E2E verdi). Residui: nessun endpoint di reporting, policy da estendere/verificare sul reverse proxy di produzione, CSP non applicata alle risposte JSON dell'API |
| Segreti in variabili d'ambiente, nessun vault | Media | infrastruttura | Vault/secret manager in ARCH-02; rotazione documentata |
| Major non aggiornate (zod 4, Nest 11, vitest 4) | Media | sviluppo | Piano di upgrade con suite completa verde |
| Nessun penetration test esterno | Media | Product Owner | Prima del go-live commerciale |
| TLS/HSTS, firewall, backup off-site | Alta (infra) | infrastruttura | Configurazione dell'ambiente reale (X.1/X.3) |

## 6. Cosa NON è stato verificato

- Penetration test, fuzzing, test di carico su superfici pubbliche.
- MFA e gestione segreti: non implementati (vedi §5). Revoca sessione chiusa in T3.15, CSP chiusa in X.7.
- Configurazione TLS, HSTS, WAF, rete del VPS: dipendono dall'ambiente reale, non esistente.
- Consegna webhook verso un ricevitore reale dell'hotel: solo loopback sintetico.
- Audit delle immagini Docker e della supply chain oltre `pnpm audit`.

## 7. Comandi eseguiti

```bash
pnpm audit                     # 25 vulnerabilità → 7 dopo gli override e drizzle 0.45.4
pnpm typecheck                 # PASS
pnpm lint                      # PASS
pnpm test:unit                 # PASS (domain 80 + api 1)
pnpm test:integration          # PASS (36 file / 176 test)
PLAYWRIGHT_BROWSERS_PATH=… bash scripts/e2e.sh   # PASS (20 test)
```

I conteggi sono quelli della sessione del 11/12/2026; si leggono dai comandi, non da questo documento.
