# Governance dello sviluppo RESMART PMS con ECC

**Ambito:** `/opt/data/ecc-develop-pms`, uso con Hermes per questo repository.  
**Scopo:** fare di ECC il workflow operativo per convertire le specifiche approvate in incrementi tracciabili, verificati e consegnabili.  
**Non scopo:** sostituire approvazioni del Product Owner, consulenza normativa, verifica umana o controllo delle modifiche esterne.

## 1. Fonti e autorità

| Fonte | Autorità |
|---|---|
| `docs/decisions.md` | Registro corrente delle decisioni approvate, proposte e rimandate. Le approvazioni formalizzate qui integrano le proposte iniziali nella specifica. |
| `docs/specifica-resmart-pms.md` | Requisiti di prodotto, ID, invarianti, criteri di accettazione, roadmap e mandato operativo. È una specifica di riferimento, non prova dell'implementazione. |
| Codice, Git e output degli strumenti | Evidenza dello stato tecnico presente. Un piano o una dichiarazione non dimostrano che una funzione esista. |
| Test, verifiche e review | Evidenza limitata esattamente agli scenari eseguiti; non estendere un PASS oltre la sua copertura. |
| ECC | Regola il processo di lavoro: discovery, pianificazione, TDD, sicurezza, verifica, review e rapporto. Non approva decisioni di prodotto né sostituisce le fonti sopra. |

Se due documenti di progetto divergono, confrontare data, stato di approvazione e registro decisioni; non risolvere silenziosamente la contraddizione. La spec stessa vieta di assumere come approvate le decisioni aperte. I default per provider non autorizzano adapter live.

## 2. Ciclo ECC obbligatorio per ogni incremento

### A. Discovery e delimitazione

- Confermare root, branch, modifiche preesistenti e checkout attivo prima di agire. Il checkout canonico noto è `/opt/data/ecc-develop-pms`; il vecchio checkout in `profiles/ecc-develop/cache/scratch/ecc-develop-pms` è una copia divergente e non va usato come codice sorgente canonico.
- Leggere il mandato pertinente della specifica, il registro decisioni, il backlog se presente e il piano di tranche applicabile.
- Classificare fatti verificati, decisioni approvate, default proposti, assunzioni e informazioni mancanti.
- Definire obiettivo, scope incluso/escluso e criteri osservabili. Collegare ogni criterio agli ID requisito applicabili.
- Fermarsi e chiedere conferma solo per scelte bloccanti: provider/adapter live, fiscalità prima del rilascio, privacy/residenza dati non coperta da decisione, sicurezza materiale, modifica irreversibile, rischio di perdita dati o cambio di specifica. Per dettagli reversibili usare un default motivato e documentarlo.

### B. Pianificazione

Prima di un incremento non banale, produrre un piano conciso con:

- ID requisiti e gate applicabili;
- componenti e ownership dei dati;
- invarianti e transizioni coinvolte;
- contratti API/eventi e compatibilità;
- migrazioni e rollback/roll-forward se applicabili;
- rischi, fallback, dipendenze esterne e decisioni richieste;
- test e altre verifiche che costituiranno evidenza di accettazione.

Non implementare tutti i moduli insieme: rispettare l'ordine T0→T4 e consegnare vertical slice verificabili.

### C. Implementazione guidata da ECC

Caricare e seguire le skill ECC pertinenti, senza simulare workflow non disponibili:

- `intent-driven-development` per trasformare scope ambiguo o rischioso in criteri di accettazione;
- `tdd-workflow` per implementazioni/fix con test automatizzabili;
- `nestjs-patterns`, `postgres-patterns`, `database-migrations`, `api-design`, `nextjs-turbopack` solo per il relativo stack/scope;
- `security-review` per auth, tenancy, privacy, pagamenti, audit e superfici esposte;
- `verification-loop` e `agent-self-evaluation` per la verifica e la consegna.

Test-first: riprodurre il comportamento atteso con un test che fallisce, implementare il minimo necessario, rifattorizzare e rieseguire la suite rilevante. Non indebolire test, lint o configurazioni per ottenere un esito verde. Usare dati sintetici e sandbox; mai credenziali reali o dati di ospiti.

### D. Verifica e gate

- Eseguire i comandi effettivamente definiti nel repository. Non inventare script mancanti; registrarli come gap.
- Per T0, considerare i gate previsti dalla specifica/piano: isolamento cross-tenant, contratti, concorrenza inventario, chiusura giornaliera riprendibile, migrazioni roundtrip, UI base, QA-01/10/14/25 e decisioni bloccanti risolte.
- Distinguere unit, integrazione, E2E, revisione manuale UX/accessibilità, sicurezza e prove sandbox/live.
- Registrare comando, checkout, data/esito, output significativo e limiti di copertura. Stati ammessi: **PASS**, **FAIL**, **NON ESEGUITO**.
- Un test fallito, saltato o non pertinente non può essere descritto come PASS. Codice compilabile da solo non è accettazione funzionale.
- Nessun gate di tranche è superato finché tutte le evidenze richieste sono presenti e riesaminate.

### E. Consegna e mantenimento dello stato

Ogni rapporto d'incremento segue il formato del §12 della specifica:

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

Aggiornare backlog, stato e tracciabilità soltanto sulla base di lavoro ed evidenze nel checkout canonico. Conservare il collegamento requisito → criterio → codice → test/evidenza → esito. Non confondere snapshot o report storici con lo stato corrente.

## 3. Limiti di autorizzazione

ECC non concede autorizzazione a commit, push, pubblicazione, deploy, uso di provider live, invio di comunicazioni, transazioni finanziarie, migrazioni distruttive o accesso a dati reali. Richiedere approvazione esplicita per tali azioni. Prima di ogni operazione esterna autorizzata, verificare ambiente e target; dopo una scrittura esterna, leggere il target e confermare l'effetto.

Le decisioni approvate non attestano conformità legale. Fiscalità italiana, adempimenti, DPA, retention e sicurezza richiedono le validazioni specialistiche e operative indicate dalla specifica prima del rilascio.

## 4. Applicazione nell'ambiente Hermes

ECC è già installato nel profilo Hermes attivo `ecc-develop`: inventario verificato nel profilo `/opt/data/profiles/ecc-develop`, install receipt `hermes-home` con target `/opt/data/profiles/ecc-develop/.hermes`, versione ECC `2.2.3`; `hermes skills list --source local` ha mostrato 61 skill locali abilitate. Non reinstallare ECC né modificare un'installazione globale.

La governance specifica RESMART è collocata nel repository tramite `.hermes.md` e questo documento. La skill di profilo `resmart-pms` deve indirizzare Hermes a queste regole quando opera sul progetto. Le skill ECC riutilizzabili restano nel profilo. Nessun `config.yaml` o hook globale è stato modificato.

Il dry-run precedente aveva usato `HOME=/opt/data/profiles/ecc-develop/home` ma l'install adapter Hermes deriva il target da `HOME/.hermes`; per questo proponeva l'inesistente `/opt/data/profiles/ecc-develop/home/.hermes`, non il vero `HERMES_HOME`. Non va usato quel piano. Il target già installato e verificato è `/opt/data/profiles/ecc-develop/.hermes`.
