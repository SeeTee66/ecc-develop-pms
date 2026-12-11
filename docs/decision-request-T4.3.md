# Richiesta di decisione — T4.3 Multi-proprietà / catene

**Data:** 11 dicembre 2026
**Stato:** APERTA — bloccante per T4.3 (FR-25-01, FR-25-14, NFR-01, ARCH-01)
**Autore:** agente di sviluppo (Hermes/ECC, profilo `ecc-develop`)
**Da decidere a:** Product Owner

## 1. Perché serve una decisione

Il primo item non spuntato del backlog è T4.3 (multi-proprietà/catene). Non è implementabile
senza una scelta del Product Owner perché tocca un invariante approvato, non un dettaglio tecnico.

Fatti verificati nel checkout canonico `/opt/data/ecc-develop-pms` (HEAD `5c4425b`, working tree pulito):

- ARCH-01 definisce l'isolamento come `tenant_id` su tutte le tabelle + RLS PostgreSQL con GUC
  `resmart.tenant_id` (`apps/api/src/db/schema.ts`, `rlsPolicyUsing`). Oggi **tenant = proprietà**:
  `tenants` porta `slug`, `timezone`, `currency`, `business_date` (campi di proprietà, non di catena).
- `users.email` è unico globalmente (`users_email_unique`): un utente non può appartenere a due tenant.
- La specifica chiede di più: §1.2 include "gruppi alberghieri e property manager"; §2.2 prevede un
  "Titolare/amministratore organizzazione" con accesso per organizzazione; **FR-25-01 è P1** e richiede
  "SaaS multi-tenant e multi-property con … selezione proprietà e scope espliciti"; **FR-25-14 (P2)**
  richiede amministrazione centralizzata di più proprietà e reporting consolidato.
- Il prodotto attuale è quindi **single-property per tenant**: conforme a DEC-01 (lancio su hotel
  indipendenti e piccole strutture) ma **non a FR-25-01 nella sua lettera P1**. La discrepanza va
  resa esplicita, non risolta in silenzio.

## 2. Opzioni

### A — Tenant = organizzazione, proprietà come secondo asse di scope

Nuova tabella `properties` sotto `tenants`; `property_id` su tutte le tabelle operative; RLS
estesa a `(tenant_id AND property_id ∈ proprietà consentite)`.

- Pro: modello definitivo, allineato alla lettera di FR-25-01/25-14; aggregazioni native.
- Contro: migrazione di ~35 tabelle e di ogni policy RLS; riscrittura dei test cross-tenant;
  `business_date`/`currency`/`slug` diventano per-proprietà; rischio elevato e lungo.
- Impatto su ARCH-01: **modifica dell'invariante** (serve approvazione esplicita).

### B — Tenant = proprietà (ARCH-01 invariato), organizzazione come raggruppamento + grant espliciti

Nuova tabella `organizations`; `tenants.organization_id`; tabella `property_grants` (utente →
tenant, con ruolo e audit); JWT con `org_id` e **tenant attivo esplicito** scelto dall'utente;
endpoint di aggregazione che leggono solo i tenant concessi, con audit per proprietà.

- Pro: nessuna modifica alle policy RLS né ai dati esistenti; isolamento resta DB-enforced;
  un grant revocato toglie accesso immediatamente; percorso incrementale e testabile.
- Contro: le query aggregate sono applicative (non una singola vista SQL); `users.email` va
  reso unico per organizzazione o si introduce un'identità globale separata; serve un endpoint
  di selezione proprietà e la sua UX.
- Impatto su ARCH-01: **nessuna modifica all'invariante**; l'organizzazione è un layer sopra.

### C — Rinviare T4.3 dopo il go-live

Nessuna modifica: si dichiara il prodotto single-property e si sposta FR-25-01/25-14 fuori dal
perimetro di lancio.

- Pro: zero rischio ora.
- Contro: contraddice FR-25-01 marcato P1; va formalizzato come deroga di specifica, non come
  silenzio; il target "gruppi/property manager" di §1.2 resta non coperto.

## 3. Decisioni richieste (numerazione proposta, da approvare)

| ID proposto | Domanda | Default proposto dall'agente |
|---|---|---|
| DEC-19 | Modello: A, B o C? | **B** — preserva ARCH-01 e consente un percorso incrementale |
| DEC-20 | Chi può concedere/revocare un grant cross-proprietà? | Solo l'amministratore dell'organizzazione; il supporto piattaforma solo con accesso temporaneo, motivato e tracciato (coerente con §2.2 e FR-25-12) |
| DEC-21 | L'identità utente è globale o per organizzazione? | Per organizzazione al lancio (email unica per organizzazione), con migrazione a identità globale come evoluzione |
| DEC-22 | T4.3 è bloccante per il go-live o post-lancio? | Post-lancio se il PO accetta la deroga a FR-25-01 P1; altrimenti bloccante |

## 4. Criteri di accettazione proposti (per l'opzione B)

- Test negativi: un utente senza grant non legge/scrive alcun dato di un'altra proprietà,
  nemmeno via ricerca, export, cache, webhook o AI (NFR-01, FR-25-01).
- Un grant revocato impedisce nuove azioni entro la finestra documentata; ogni grant/revoca è in audit.
- L'endpoint di aggregazione restituisce solo le proprietà concesse e dichiara i totali per proprietà.
- La selezione della proprietà attiva è esplicita e non modifica il `tenant_id` della sessione
  senza una nuova risoluzione server-side.
- Migrazione Drizzle con journal, test di integrazione cross-tenant dedicati, E2E di switch proprietà.

## 5. Cosa NON è stato fatto

T4.3 non è stato implementato: nessuna migrazione, nessun endpoint, nessuna modifica a schema o RLS.
Il codice resta allo stato verde documentato in `docs/project-status.md`. X.4 (migrazione legacy)
resta bloccato per assenza di un campione di export reale e della policy di cutover.

## 6. Come sbloccare

Il Product Owner risponde a DEC-19…DEC-22 (bastano le scelte, anche in forma sintetica: "B, admin
organizzazione, identità per organizzazione, post-lancio"). Ricevuta la risposta, l'agente registra
le decisioni in `docs/decisions.md`, aggiorna il backlog e implementa T4.3 end-to-end.
