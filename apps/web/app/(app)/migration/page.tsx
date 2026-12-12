import type { MigrationRunDto } from '@resmart/contracts';

import { approveMigrationCutover, runMigrationDryRun } from '@/app/actions';
import { apiFetch } from '@/lib/api';

function money(amount: number, currency: string): string {
  return (amount / 100).toFixed(2) + ' ' + currency;
}

const ERROR_MESSAGE: Record<string, string> = {
  invalid: 'Operazione non riuscita: verifica i campi e riprova.',
  json: 'Il testo incollato non è JSON valido.',
  envelope: 'L’esportazione non rispetta il formato resmart.legacy-export/1: controlla i campi segnalati.',
  note: 'Per approvare il cutover serve una nota di almeno 3 caratteri (finestra e responsabile).',
  blocked: 'Approvazione rifiutata: l’analisi ha differenze bloccanti. Correggi l’export e lancia un nuovo dry run.'
};

const STATUS_LABEL: Record<string, string> = {
  dry_run: 'Analisi (dry run)',
  approved: 'Cutover approvato'
};

export default async function MigrationPage({
  searchParams
}: {
  searchParams: Promise<{ error?: string; created?: string; approved?: string }>;
}) {
  const sp = await searchParams;
  const runs = await apiFetch<MigrationRunDto[]>('/migration/runs');
  const list = runs.status === 200 ? runs.data : [];
  const currency = 'EUR';

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        <h2 className="text-xl font-semibold">Migrazione da PMS legacy</h2>
        <p className="text-sm text-stone-600">
          L’import parte sempre da un’analisi in sola lettura: nessuna camera, ospite o prenotazione viene scritta.
          L’approvazione del cutover è consentita solo se l’analisi non ha differenze bloccanti e i saldi dichiarati
          dal vecchio sistema coincidono con le righe esportate.
        </p>
        {sp.error ? (
          <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
            {ERROR_MESSAGE[sp.error] ?? ERROR_MESSAGE.invalid}
          </p>
        ) : null}
        {sp.created ? (
          <p data-testid="migration-created" className="rounded-lg bg-stone-100 px-3 py-2 text-sm text-stone-700">
            Analisi completata: esito e differenze sono elencati qui sotto.
          </p>
        ) : null}
        {sp.approved ? (
          <p data-testid="migration-approved" className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
            Cutover approvato e registrato a log.
          </p>
        ) : null}
      </header>

      <section className="rounded-xl border border-stone-200 bg-white p-4">
        <h3 className="mb-3 text-sm font-semibold uppercase tracking-wide text-stone-500">Nuova analisi (dry run)</h3>
        <form action={runMigrationDryRun} className="grid gap-3">
          <label className="flex flex-col gap-1 text-sm">
            Etichetta esportazione
            <input name="sourceLabel" required maxLength={120} className="rounded-lg border border-stone-300 px-3 py-2" />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Esportazione (JSON, formato resmart.legacy-export/1)
            <textarea
              name="envelope"
              required
              rows={10}
              className="rounded-lg border border-stone-300 px-3 py-2 font-mono text-xs"
              defaultValue={'{\n  "format": "resmart.legacy-export/1",\n  "property": { "name": "Hotel", "timezone": "Europe/Rome", "currency": "EUR" },\n  "rooms": [],\n  "guests": [],\n  "reservations": [],\n  "totals": { "receivableMinor": 0, "paymentsMinor": 0 }\n}'}
            />
          </label>
          <button type="submit" className="justify-self-start rounded-lg bg-stone-900 px-4 py-2 text-white hover:bg-stone-700">
            Analizza esportazione
          </button>
        </form>
      </section>

      <section className="space-y-3">
        <h3 className="text-sm font-semibold uppercase tracking-wide text-stone-500">Analisi registrate</h3>
        {runs.status !== 200 ? (
          <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
            Analisi non disponibili: verifica i permessi del tuo ruolo.
          </p>
        ) : list.length === 0 ? (
          <p className="text-sm text-stone-500">Nessuna analisi registrata.</p>
        ) : (
          <ul className="space-y-3">
            {list.map((run) => {
              const blocking = run.issues.filter((issue) => issue.severity === 'blocking');
              return (
                <li key={run.id} data-testid="migration-run" className="rounded-xl border border-stone-200 bg-white p-4">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <div>
                      <p className="text-sm font-semibold">{run.sourceLabel}</p>
                      <p className="text-xs text-stone-500">
                        {run.createdAt.replace('T', ' ').slice(0, 16)} · prenotazioni {run.summary.reservations} · notti {run.summary.nights}
                      </p>
                    </div>
                    <span data-testid="migration-status" className="text-sm font-medium">
                      {STATUS_LABEL[run.status] ?? run.status}
                    </span>
                  </div>

                  <dl className="mt-3 grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
                    <div>
                      <dt className="text-xs uppercase text-stone-500">Bloccanti</dt>
                      <dd data-testid="migration-blocking" className="font-semibold">{run.blockingCount}</dd>
                    </div>
                    <div>
                      <dt className="text-xs uppercase text-stone-500">Avvisi</dt>
                      <dd>{run.warningCount}</dd>
                    </div>
                    <div>
                      <dt className="text-xs uppercase text-stone-500">Crediti dichiarati</dt>
                      <dd>{money(run.reconciliation.declaredReceivableMinor, currency)}</dd>
                    </div>
                    <div>
                      <dt className="text-xs uppercase text-stone-500">Crediti calcolati</dt>
                      <dd data-testid="migration-reconciliation">
                        {money(run.reconciliation.computedReceivableMinor, currency)}{' '}
                        <span className={run.reconciliation.matched ? 'text-emerald-700' : 'text-red-700'}>
                          {run.reconciliation.matched ? 'quadra' : 'differenza ' + money(run.reconciliation.receivableDifferenceMinor, currency)}
                        </span>
                      </dd>
                    </div>
                  </dl>

                  {run.issues.length > 0 ? (
                    <ul data-testid="migration-issues" className="mt-3 space-y-1 text-sm">
                      {run.issues.slice(0, 8).map((issue, index) => (
                        <li key={issue.code + index} className={issue.severity === 'blocking' ? 'text-red-700' : 'text-amber-700'}>
                          <strong>{issue.code}</strong> · {issue.entity} {issue.ref}: {issue.message}
                        </li>
                      ))}
                    </ul>
                  ) : null}

                  {run.status === 'dry_run' && blocking.length === 0 ? (
                    <form action={approveMigrationCutover} className="mt-3 flex flex-wrap items-end gap-2">
                      <input type="hidden" name="id" value={run.id} />
                      <label className="flex flex-1 flex-col gap-1 text-sm">
                        Nota di approvazione (finestra di cutover e responsabile)
                        <input name="note" required minLength={3} className="rounded-lg border border-stone-300 px-3 py-2" />
                      </label>
                      <button type="submit" className="rounded-lg bg-stone-900 px-4 py-2 text-white hover:bg-stone-700">
                        Approva cutover
                      </button>
                    </form>
                  ) : null}

                  {run.status === 'dry_run' && blocking.length > 0 ? (
                    <p className="mt-3 text-sm text-red-700">
                      Approvazione non disponibile: {blocking.length} differenza/e bloccante/i da correggere nell’export.
                    </p>
                  ) : null}

                  {run.status === 'approved' ? (
                    <p className="mt-3 text-sm text-emerald-800">
                      Approvato il {run.approvedAt ? run.approvedAt.replace('T', ' ').slice(0, 16) : '—'} · nota: {run.approvalNote}
                    </p>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
