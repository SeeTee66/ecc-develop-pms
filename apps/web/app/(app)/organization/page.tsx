import type { OrganizationDto, OrganizationPropertyKpiDto } from '@resmart/contracts';

import { createOrganization, grantProperty, issueConsentCode, revokePropertyGrant } from '@/app/actions';
import { apiFetch } from '@/lib/api';

function money(amount: number, currency: string): string {
  return `${(amount / 100).toFixed(2)} ${currency}`;
}

const ERROR_MESSAGE: Record<string, string> = {
  invalid: 'Dati mancanti o non validi.',
  exists: 'Non è stato possibile creare l’organizzazione.',
  code: 'Non è stato possibile generare il codice di consenso.',
  consent: 'Codice di consenso non valido, scaduto o già usato. Fattelo generare dall’amministratore della struttura.',
  grant: 'Collegamento non riuscito: verifica lo slug della struttura.',
  revoke: 'Revoca non riuscita.'
};

/**
 * T4.3 (DEC-19/20/21/22, option B): the organization aggregates properties, but a
 * property enters only with a consent code its own admin generated. The page shows
 * the consolidated view and never hides which properties are actually granted.
 */
export default async function OrganizationPage({
  searchParams
}: {
  searchParams: Promise<{ error?: string; created?: string; code?: string; granted?: string; revoked?: string }>;
}) {
  const sp = await searchParams;
  const orgs = await apiFetch<OrganizationDto[]>('/organizations');
  const organizations = orgs.status === 200 ? orgs.data : [];

  const overviews = new Map<string, OrganizationPropertyKpiDto[]>();
  for (const org of organizations) {
    const kpi = await apiFetch<OrganizationPropertyKpiDto[]>(`/organizations/${org.id}/overview`);
    if (kpi.status === 200) overviews.set(org.id, kpi.data);
  }

  return (
    <div className="space-y-6">
      <header className="space-y-2">
        <h1 className="text-2xl font-semibold">Organizzazione</h1>
        <p className="max-w-3xl text-sm text-muted-foreground">
          Una struttura resta l’unità di isolamento: l’organizzazione aggrega solo le strutture che hanno
          rilasciato un codice di consenso. Ogni lettura consolidata è registrata nell’audit.
        </p>
      </header>

      {sp.code ? (
        <div role="status" className="rounded-lg bg-success/10 px-4 py-3 text-sm text-success">
          Codice di consenso: <strong className="font-mono" data-testid="consent-code">{sp.code}</strong> — valido 24 ore, uso
          singolo. Comunicalo all’amministratore dell’organizzazione.
        </div>
      ) : null}
      {sp.created ? <p role="status" className="rounded-lg bg-success/10 px-4 py-3 text-sm text-success">Organizzazione creata.</p> : null}
      {sp.granted ? <p role="status" className="rounded-lg bg-success/10 px-4 py-3 text-sm text-success">Struttura collegata.</p> : null}
      {sp.revoked ? <p role="status" className="rounded-lg bg-muted px-4 py-3 text-sm text-foreground/80">Collegamento revocato.</p> : null}
      {sp.error ? <p role="alert" className="rounded-lg bg-destructive/10 px-4 py-3 text-sm text-destructive">{ERROR_MESSAGE[sp.error] ?? 'Operazione non riuscita.'}</p> : null}

      <section className="grid gap-4 md:grid-cols-2">
        <div className="rounded-xl border border-border bg-card p-4">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Crea organizzazione</h2>
          <form action={createOrganization} className="mt-3 flex flex-wrap items-end gap-3">
            <label className="flex-1 text-sm">
              <span className="mb-1 block text-muted-foreground">Nome</span>
              <input name="name" required minLength={2} className="w-full rounded-lg border border-input px-3 py-2" placeholder="Gruppo alberghiero" />
            </label>
            <button type="submit" className="rounded-lg bg-primary px-4 py-2 text-primary-foreground hover:bg-primary/85">Crea</button>
          </form>
        </div>

        <div className="rounded-xl border border-border bg-card p-4">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Consenso per questa struttura</h2>
          <p className="mt-2 text-xs text-muted-foreground">
            Genera un codice monouso per autorizzare un’organizzazione ad aggregare questa struttura. Nessuna
            organizzazione può collegarla senza questo codice.
          </p>
          <form action={issueConsentCode} className="mt-3">
            <button type="submit" className="rounded-lg border border-input px-4 py-2 text-sm hover:bg-muted/50">
              Genera codice di consenso
            </button>
          </form>
        </div>
      </section>

      {organizations.length === 0 ? (
        <p className="rounded-xl border border-dashed border-input p-6 text-sm text-muted-foreground">
          Nessuna organizzazione. Creane una per vedere le strutture aggregate.
        </p>
      ) : (
        organizations.map((org) => {
          const kpi = overviews.get(org.id) ?? [];
          return (
            <section key={org.id} className="space-y-3 rounded-xl border border-border bg-card p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-lg font-semibold">{org.name}</h2>
                <span className="rounded-full bg-muted px-3 py-1 text-xs text-muted-foreground">{org.role === 'org_admin' ? 'Amministratore' : 'Lettura'}</span>
              </div>

              <form action={grantProperty} className="flex flex-wrap items-end gap-3 rounded-lg bg-muted/50 p-3">
                <input type="hidden" name="organizationId" value={org.id} />
                <label className="text-sm">
                  <span className="mb-1 block text-muted-foreground">Slug struttura</span>
                  <input name="slug" required className="rounded-lg border border-input px-3 py-2 font-mono text-sm" placeholder="hotel-sud" />
                </label>
                <label className="text-sm">
                  <span className="mb-1 block text-muted-foreground">Codice di consenso</span>
                  <input name="consentCode" required minLength={8} className="rounded-lg border border-input px-3 py-2 font-mono text-sm" placeholder="A1B2C3D4E5" />
                </label>
                <button type="submit" className="rounded-lg bg-primary px-4 py-2 text-primary-foreground hover:bg-primary/85">Collega</button>
              </form>

              {kpi.length === 0 ? (
                <p className="text-sm text-muted-foreground">Nessuna struttura collegata.</p>
              ) : (
                <table className="w-full text-sm">
                  <thead className="text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <tr>
                      <th className="py-2">Struttura</th>
                      <th>Camere</th>
                      <th>Occupate</th>
                      <th>Arrivi</th>
                      <th>Partenze</th>
                      <th>Ricavo 30 gg</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {kpi.map((row) => (
                      <tr key={row.tenantId} className="border-t border-border/60">
                        <td className="py-2">
                          <div className="font-medium">{row.name}</div>
                          <div className="font-mono text-xs text-muted-foreground">{row.slug}</div>
                        </td>
                        <td>{row.rooms}</td>
                        <td>{row.occupied}</td>
                        <td>{row.arrivalsToday}</td>
                        <td>{row.departuresToday}</td>
                        <td>{money(row.revenue30d.amount, row.revenue30d.currency)}</td>
                        <td className="text-right">
                          <form action={revokePropertyGrant}>
                            <input type="hidden" name="organizationId" value={org.id} />
                            <input type="hidden" name="tenantId" value={row.tenantId} />
                            <button type="submit" className="text-xs text-destructive underline">Revoca</button>
                          </form>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>
          );
        })
      )}
    </div>
  );
}
