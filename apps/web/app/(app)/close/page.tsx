import { runClose } from '@/app/actions';
import { PageHeader } from '@/components/page-header';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { apiFetch } from '@/lib/api';
import type { CloseRunDto, MeDto } from '@resmart/contracts';

function previousDay(iso: string): string {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

export default async function ClosePage() {
  const [status, me] = await Promise.all([apiFetch<CloseRunDto>('/close'), apiFetch<MeDto>('/me')]);

  const businessDate = me.status === 200 ? me.data.tenant.businessDate : null;
  const run: CloseRunDto | null = status.status === 200 && status.data ? status.data : null;
  let lastClosed: CloseRunDto | null = null;
  // The pointer already advanced: surface the run of the previous business date,
  // so the operator sees the close that happened instead of an empty panel.
  if (!run && businessDate) {
    const prev = await apiFetch<CloseRunDto>(`/close?businessDate=${previousDay(businessDate)}`);
    if (prev.status === 200 && prev.data) lastClosed = prev.data;
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <PageHeader
          title="Chiusura giornata"
          description="La chiusura posta le notti soggiornate, riconcilia e avanza la data aziendale una sola volta (riprendibile in caso di interruzione)."
        />
        {businessDate ? (
          <p className="text-sm text-muted-foreground">
            Data aziendale corrente: <strong>{businessDate}</strong>
          </p>
        ) : null}
      </div>

      <Card>
        <CardContent>
          {run ? (
            <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm md:grid-cols-4">
              <div>
                <dt className="text-muted-foreground">Data</dt>
                <dd className="font-medium">{run.businessDate}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Stato</dt>
                <dd className="font-medium">{run.state}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Prossimo step</dt>
                <dd className="font-medium">{run.step}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Notti postate</dt>
                <dd className="font-medium">{run.postedNights}</dd>
              </div>
              {run.error ? (
                <div className="col-span-2 md:col-span-4">
                  <dt className="text-muted-foreground">Errore</dt>
                  <dd className="text-destructive">{run.error}</dd>
                </div>
              ) : null}
            </dl>
          ) : (
            <div className="flex flex-col gap-2 text-sm text-muted-foreground">
              <p>La data aziendale corrente non risulta ancora chiusa.</p>
              {lastClosed ? (
                <p>
                  Ultima chiusura registrata: <strong>{lastClosed.businessDate}</strong> ({lastClosed.state},{' '}
                  {lastClosed.postedNights} notti postate).
                </p>
              ) : null}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardContent>
          <form action={runClose} className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-2 text-sm">
              <Label htmlFor="close-business-date">Data aziendale (opzionale)</Label>
              <Input id="close-business-date" name="businessDate" type="date" />
            </div>
            <Button type="submit">Esegui chiusura</Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
