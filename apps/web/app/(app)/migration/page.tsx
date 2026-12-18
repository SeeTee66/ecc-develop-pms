import type { MigrationRunDto } from '@resmart/contracts';

import { applyMigrationCutover, approveMigrationCutover, runMigrationDryRun } from '@/app/actions';
import { FormAlert } from '@/components/form-alert';
import { PageHeader } from '@/components/page-header';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { apiFetch } from '@/lib/api';
import { nativeTextareaClass } from '@/lib/ui';

function money(amount: number, currency: string): string {
  return (amount / 100).toFixed(2) + ' ' + currency;
}

const ERROR_MESSAGE: Record<string, string> = {
  invalid: 'Operazione non riuscita: verifica i campi e riprova.',
  json: 'Il testo incollato non è JSON valido.',
  envelope: 'L’esportazione non rispetta il formato resmart.legacy-export/1: controlla i campi segnalati.',
  note: 'Per approvare il cutover serve una nota di almeno 3 caratteri (finestra e responsabile).',
  blocked: 'Approvazione rifiutata: l’analisi ha differenze bloccanti. Correggi l’export e lancia un nuovo dry run.',
  payload: 'Applicazione rifiutata: l’esportazione incollata non è identica a quella approvata (sha256 diverso). Ripeti lo stesso file.',
  applied: 'Applicazione già eseguita per questa analisi: i dati sono già stati scritti.'
};

const STATUS_LABEL: Record<string, string> = {
  dry_run: 'Analisi (dry run)',
  approved: 'Cutover approvato',
  applied: 'Import applicato'
};

export default async function MigrationPage({
  searchParams
}: {
  searchParams: Promise<{ error?: string; created?: string; approved?: string; applied?: string }>;
}) {
  const sp = await searchParams;
  const runs = await apiFetch<MigrationRunDto[]>('/migration/runs');
  const list = runs.status === 200 ? runs.data : [];
  const currency = 'EUR';

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Migrazione da PMS legacy"
        description="L’import parte sempre da un’analisi in sola lettura: nessuna camera, ospite o prenotazione viene scritta. L’approvazione del cutover è consentita solo se l’analisi non ha differenze bloccanti e i saldi dichiarati dal vecchio sistema coincidono con le righe esportate."
      />

      {sp.error ? <FormAlert>{ERROR_MESSAGE[sp.error] ?? ERROR_MESSAGE.invalid}</FormAlert> : null}
      {sp.created ? (
        <p data-testid="migration-created" className="rounded-lg bg-muted px-3 py-2 text-sm text-foreground/80">
          Analisi completata: esito e differenze sono elencati qui sotto.
        </p>
      ) : null}
      {sp.approved ? (
        <p data-testid="migration-approved" className="rounded-lg border border-success/30 bg-success/10 px-3 py-2 text-sm text-success">
          Cutover approvato e registrato a log.
        </p>
      ) : null}
      {sp.applied ? (
        <p data-testid="migration-applied" className="rounded-lg border border-success/30 bg-success/10 px-3 py-2 text-sm text-success">
          Import applicato: camere, ospiti, prenotazioni con notti congelate, soggiorni e saldi iniziali sono stati scritti nella proprietà.
        </p>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Nuova analisi (dry run)</CardTitle>
        </CardHeader>
        <CardContent>
          <form action={runMigrationDryRun} className="grid gap-3">
            <div className="flex flex-col gap-2 text-sm">
              <Label htmlFor="migration-source-label">Etichetta esportazione</Label>
              <Input id="migration-source-label" name="sourceLabel" required maxLength={120} />
            </div>
            <div className="flex flex-col gap-2 text-sm">
              <Label htmlFor="migration-envelope">Esportazione (JSON, formato resmart.legacy-export/1)</Label>
              <textarea
                id="migration-envelope"
                name="envelope"
                required
                rows={10}
                className={`${nativeTextareaClass} font-mono text-xs`}
                defaultValue={'{\n  "format": "resmart.legacy-export/1",\n  "property": { "name": "Hotel", "timezone": "Europe/Rome", "currency": "EUR" },\n  "rooms": [],\n  "guests": [],\n  "reservations": [],\n  "totals": { "receivableMinor": 0, "paymentsMinor": 0 }\n}'}
              />
            </div>
            <Button type="submit" className="justify-self-start">
              Analizza esportazione
            </Button>
          </form>
        </CardContent>
      </Card>

      <section className="flex flex-col gap-3">
        <h3 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Analisi registrate</h3>
        {runs.status !== 200 ? (
          <FormAlert>Analisi non disponibili: verifica i permessi del tuo ruolo.</FormAlert>
        ) : list.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nessuna analisi registrata.</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {list.map((run) => {
              const blocking = run.issues.filter((issue) => issue.severity === 'blocking');
              return (
                <li key={run.id} data-testid="migration-run">
                  <Card>
                    <CardContent className="flex flex-col gap-3">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <div>
                          <p className="text-sm font-semibold">{run.sourceLabel}</p>
                          <p className="text-xs text-muted-foreground">
                            {run.createdAt.replace('T', ' ').slice(0, 16)} · prenotazioni {run.summary.reservations} · notti {run.summary.nights}
                          </p>
                        </div>
                        <span data-testid="migration-status" className="text-sm font-medium">
                          {STATUS_LABEL[run.status] ?? run.status}
                        </span>
                      </div>

                      <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
                        <div>
                          <dt className="text-xs uppercase text-muted-foreground">Bloccanti</dt>
                          <dd data-testid="migration-blocking" className="font-semibold">{run.blockingCount}</dd>
                        </div>
                        <div>
                          <dt className="text-xs uppercase text-muted-foreground">Avvisi</dt>
                          <dd>{run.warningCount}</dd>
                        </div>
                        <div>
                          <dt className="text-xs uppercase text-muted-foreground">Crediti dichiarati</dt>
                          <dd>{money(run.reconciliation.declaredReceivableMinor, currency)}</dd>
                        </div>
                        <div>
                          <dt className="text-xs uppercase text-muted-foreground">Crediti calcolati</dt>
                          <dd data-testid="migration-reconciliation">
                            {money(run.reconciliation.computedReceivableMinor, currency)}{' '}
                            <span className={run.reconciliation.matched ? 'text-success' : 'text-destructive'}>
                              {run.reconciliation.matched ? 'quadra' : 'differenza ' + money(run.reconciliation.receivableDifferenceMinor, currency)}
                            </span>
                          </dd>
                        </div>
                      </dl>

                      {run.issues.length > 0 ? (
                        <ul data-testid="migration-issues" className="flex flex-col gap-1 text-sm">
                          {run.issues.slice(0, 8).map((issue, index) => (
                            <li key={issue.code + index} className={issue.severity === 'blocking' ? 'text-destructive' : 'text-warning'}>
                              <strong>{issue.code}</strong> · {issue.entity} {issue.ref}: {issue.message}
                            </li>
                          ))}
                        </ul>
                      ) : null}

                      {run.status === 'dry_run' && blocking.length === 0 ? (
                        <form action={approveMigrationCutover} className="flex flex-wrap items-end gap-2">
                          <input type="hidden" name="id" value={run.id} />
                          <div className="flex flex-1 flex-col gap-2 text-sm">
                            <Label htmlFor={`migration-approve-note-${run.id}`}>
                              Nota di approvazione (finestra di cutover e responsabile)
                            </Label>
                            <Input id={`migration-approve-note-${run.id}`} name="note" required minLength={3} />
                          </div>
                          <Button type="submit">Approva cutover</Button>
                        </form>
                      ) : null}

                      {run.status === 'dry_run' && blocking.length > 0 ? (
                        <p className="text-sm text-destructive">
                          Approvazione non disponibile: {blocking.length} differenza/e bloccante/i da correggere nell’export.
                        </p>
                      ) : null}

                      {run.status === 'approved' ? (
                        <div className="flex flex-col gap-3">
                          <p className="text-sm text-success">
                            Approvato il {run.approvedAt ? run.approvedAt.replace('T', ' ').slice(0, 16) : '—'} · nota: {run.approvalNote}
                          </p>
                          <form action={applyMigrationCutover} className="grid gap-2 rounded-lg bg-muted/50 p-3">
                            <input type="hidden" name="id" value={run.id} />
                            <div className="flex flex-col gap-2 text-sm">
                              <Label htmlFor={`migration-apply-envelope-${run.id}`}>
                                Riesporta l’esportazione approvata (deve essere identica: sha256 {run.payloadSha256.slice(0, 12)}…)
                              </Label>
                              <textarea
                                id={`migration-apply-envelope-${run.id}`}
                                name="envelope"
                                required
                                rows={6}
                                className={`${nativeTextareaClass} font-mono text-xs`}
                              />
                            </div>
                            <div className="flex flex-col gap-2 text-sm">
                              <Label htmlFor={`migration-apply-note-${run.id}`}>
                                Nota di applicazione (responsabile della finestra)
                              </Label>
                              <Input id={`migration-apply-note-${run.id}`} name="note" required minLength={3} />
                            </div>
                            <Button type="submit" className="justify-self-start bg-success text-success-foreground hover:bg-success/90">
                              Applica import
                            </Button>
                          </form>
                        </div>
                      ) : null}

                      {run.status === 'applied' ? (
                        <div data-testid="migration-applied-counts" className="flex flex-col gap-1 text-sm text-success">
                          <p>
                            Applicato il {run.appliedAt ? run.appliedAt.replace('T', ' ').slice(0, 16) : '—'} · nota: {run.applyNote}
                          </p>
                          {run.appliedCounts ? (
                            <p>
                              camere create {run.appliedCounts.roomsCreated} · riusate {run.appliedCounts.roomsReused} · ospiti creati{' '}
                              {run.appliedCounts.guestsCreated} · riusati {run.appliedCounts.guestsReused} · prenotazioni{' '}
                              {run.appliedCounts.reservations} · notti {run.appliedCounts.rateNights} · soggiorni {run.appliedCounts.stays} ·
                              casse {run.appliedCounts.folios} · saldo iniziale {money(run.appliedCounts.openingBalanceMinor, currency)}
                            </p>
                          ) : null}
                          <p className="text-xs text-muted-foreground">I dati non sono più riapplicabili: un nuovo import richiede un nuovo dry run.</p>
                        </div>
                      ) : null}
                    </CardContent>
                  </Card>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
