import { runClose } from '@/app/actions';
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
      <section className="flex flex-col gap-2">
        <h2 className="text-xl font-semibold">Chiusura giornata</h2>
        <p className="text-sm text-muted-foreground">
          La chiusura posta le notti soggiornate, riconcilia e avanza la data aziendale una sola volta
          (riprendibile in caso di interruzione).
        </p>
        {businessDate ? (
          <p className="text-sm text-muted-foreground">
            Data aziendale corrente: <strong>{businessDate}</strong>
          </p>
        ) : null}
      </section>

      <section className="rounded-xl border border-border bg-card p-4">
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
      </section>

      <form action={runClose} className="flex flex-wrap items-end gap-3 rounded-xl border border-border bg-card p-4">
        <label className="flex flex-col gap-1 text-sm">
          Data aziendale (opzionale)
          <input name="businessDate" type="date" className="rounded-lg border border-input px-3 py-2" />
        </label>
        <button type="submit" className="rounded-lg bg-primary px-4 py-2 text-primary-foreground hover:bg-primary/85">
          Esegui chiusura
        </button>
      </form>
    </div>
  );
}
