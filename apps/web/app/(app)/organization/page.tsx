import type { OrganizationDto, OrganizationPropertyKpiDto } from '@resmart/contracts';

import { createOrganization, grantProperty, issueConsentCode, revokePropertyGrant } from '@/app/actions';
import { FormAlert } from '@/components/form-alert';
import { PageHeader } from '@/components/page-header';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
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
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Organizzazione"
        description="Una struttura resta l’unità di isolamento: l’organizzazione aggrega solo le strutture che hanno rilasciato un codice di consenso. Ogni lettura consolidata è registrata nell’audit."
      />

      {sp.code ? (
        <div role="status" className="rounded-lg border border-success/30 bg-success/10 px-4 py-3 text-sm text-success">
          Codice di consenso: <strong className="font-mono" data-testid="consent-code">{sp.code}</strong> — valido 24 ore, uso
          singolo. Comunicalo all’amministratore dell’organizzazione.
        </div>
      ) : null}
      {sp.created ? (
        <p role="status" className="rounded-lg border border-success/30 bg-success/10 px-4 py-3 text-sm text-success">
          Organizzazione creata.
        </p>
      ) : null}
      {sp.granted ? (
        <p role="status" className="rounded-lg border border-success/30 bg-success/10 px-4 py-3 text-sm text-success">
          Struttura collegata.
        </p>
      ) : null}
      {sp.revoked ? (
        <p role="status" className="rounded-lg bg-muted px-4 py-3 text-sm text-foreground/80">
          Collegamento revocato.
        </p>
      ) : null}
      {sp.error ? <FormAlert>{ERROR_MESSAGE[sp.error] ?? 'Operazione non riuscita.'}</FormAlert> : null}

      <section className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Crea organizzazione</CardTitle>
          </CardHeader>
          <CardContent>
            <form action={createOrganization} className="flex flex-wrap items-end gap-3">
              <div className="flex flex-1 flex-col gap-2 text-sm">
                <Label htmlFor="organization-name">Nome</Label>
                <Input id="organization-name" name="name" required minLength={2} placeholder="Gruppo alberghiero" className="w-full" />
              </div>
              <Button type="submit">Crea</Button>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Consenso per questa struttura</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <p className="text-xs text-muted-foreground">
              Genera un codice monouso per autorizzare un’organizzazione ad aggregare questa struttura. Nessuna
              organizzazione può collegarla senza questo codice.
            </p>
            <form action={issueConsentCode}>
              <Button type="submit" variant="outline">
                Genera codice di consenso
              </Button>
            </form>
          </CardContent>
        </Card>
      </section>

      {organizations.length === 0 ? (
        <p className="rounded-xl border border-dashed border-input p-6 text-sm text-muted-foreground">
          Nessuna organizzazione. Creane una per vedere le strutture aggregate.
        </p>
      ) : (
        organizations.map((org) => {
          const kpi = overviews.get(org.id) ?? [];
          return (
            <Card key={org.id}>
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle>{org.name}</CardTitle>
                  <span className="rounded-full bg-muted px-3 py-1 text-xs text-muted-foreground">
                    {org.role === 'org_admin' ? 'Amministratore' : 'Lettura'}
                  </span>
                </div>
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                <form action={grantProperty} className="flex flex-wrap items-end gap-3 rounded-lg bg-muted/50 p-3">
                  <input type="hidden" name="organizationId" value={org.id} />
                  <div className="flex flex-col gap-2 text-sm">
                    <Label htmlFor={`grant-slug-${org.id}`}>Slug struttura</Label>
                    <Input id={`grant-slug-${org.id}`} name="slug" required className="font-mono text-sm" placeholder="hotel-sud" />
                  </div>
                  <div className="flex flex-col gap-2 text-sm">
                    <Label htmlFor={`grant-consent-${org.id}`}>Codice di consenso</Label>
                    <Input
                      id={`grant-consent-${org.id}`}
                      name="consentCode"
                      required
                      minLength={8}
                      className="font-mono text-sm"
                      placeholder="A1B2C3D4E5"
                    />
                  </div>
                  <Button type="submit">Collega</Button>
                </form>

                {kpi.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Nessuna struttura collegata.</p>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Struttura</TableHead>
                        <TableHead>Camere</TableHead>
                        <TableHead>Occupate</TableHead>
                        <TableHead>Arrivi</TableHead>
                        <TableHead>Partenze</TableHead>
                        <TableHead>Ricavo 30 gg</TableHead>
                        <TableHead />
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {kpi.map((row) => (
                        <TableRow key={row.tenantId}>
                          <TableCell>
                            <div className="font-medium">{row.name}</div>
                            <div className="font-mono text-xs text-muted-foreground">{row.slug}</div>
                          </TableCell>
                          <TableCell>{row.rooms}</TableCell>
                          <TableCell>{row.occupied}</TableCell>
                          <TableCell>{row.arrivalsToday}</TableCell>
                          <TableCell>{row.departuresToday}</TableCell>
                          <TableCell>{money(row.revenue30d.amount, row.revenue30d.currency)}</TableCell>
                          <TableCell className="text-right">
                            <form action={revokePropertyGrant}>
                              <input type="hidden" name="organizationId" value={org.id} />
                              <input type="hidden" name="tenantId" value={row.tenantId} />
                              <Button type="submit" variant="link" size="xs" className="text-destructive">
                                Revoca
                              </Button>
                            </form>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </CardContent>
            </Card>
          );
        })
      )}
    </div>
  );
}
