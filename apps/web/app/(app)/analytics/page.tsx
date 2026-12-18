import Link from 'next/link';

import { apiFetch } from '@/lib/api';

interface MoneyDto {
  amount: number;
  currency: string;
}

interface AnalyticsPaceDto {
  windowDays: number;
  onBooks: { occupancy: number; soldNights: number; availableNights: number; revenue: MoneyDto };
  pickup: { reservations: number; roomNights: number; revenue: MoneyDto; since: string };
}

interface AnalyticsDto {
  from: string;
  to: string;
  days: number;
  rooms: number;
  availableNights: number;
  soldNights: number;
  revenue: MoneyDto;
  occupancy: number;
  adr: MoneyDto;
  revpar: MoneyDto;
  byDay: { date: string; soldNights: number; revenue: MoneyDto }[];
}

function iso(offsetDays = 0): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + offsetDays);
  return date.toISOString().slice(0, 10);
}

function euro(money: MoneyDto): string {
  return `${(money.amount / 100).toFixed(2)} ${money.currency}`;
}

export default async function AnalyticsPage({
  searchParams
}: {
  searchParams: Promise<{ from?: string; to?: string; error?: string }>;
}) {
  const sp = await searchParams;
  const from = sp.from ?? iso(0);
  const to = sp.to ?? iso(7);

  const [res, pace] = await Promise.all([
    apiFetch<AnalyticsDto>(`/analytics/kpis?from=${from}&to=${to}`),
    apiFetch<AnalyticsPaceDto>(`/analytics/pace?from=${from}&to=${to}&windowDays=7`)
  ]);

  return (
    <div className="space-y-6">
      <header className="space-y-2">
        <h2 className="text-xl font-semibold">Andamento commerciale</h2>
        <p className="text-sm text-muted-foreground">
          Occupazione, ADR e RevPAR sulle notti vendute (snapshot del prezzo di vendita), non sui listini attuali.
        </p>
        <form method="get" className="flex flex-wrap items-end gap-3 text-sm">
          <label className="flex flex-col gap-1">
            Dal
            <input
              name="from"
              type="date"
              defaultValue={from}
              className="rounded-lg border border-input px-3 py-2"
            />
          </label>
          <label className="flex flex-col gap-1">
            Al
            <input name="to" type="date" defaultValue={to} className="rounded-lg border border-input px-3 py-2" />
          </label>
          <button type="submit" className="rounded-lg bg-primary px-4 py-2 text-primary-foreground hover:bg-primary/85">
            Aggiorna
          </button>
        </form>
        {res.status > 299 ? (
          <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
            Intervallo non valido: scegli due date con la seconda successiva alla prima.
          </p>
        ) : null}
      </header>

      {res.status <= 299 ? (
        <>
          <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <article className="rounded-xl border border-border bg-card p-4">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Occupazione</h3>
              <p className="mt-1 text-2xl font-semibold" data-testid="occupancy">
                {(res.data.occupancy * 100).toFixed(1)}%
              </p>
              <p className="text-xs text-muted-foreground">
                {res.data.soldNights} di {res.data.availableNights} notti disponibili
              </p>
            </article>
            <article className="rounded-xl border border-border bg-card p-4">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">ADR</h3>
              <p className="mt-1 text-2xl font-semibold" data-testid="adr">
                {euro(res.data.adr)}
              </p>
              <p className="text-xs text-muted-foreground">ricavo medio per notte venduta</p>
            </article>
            <article className="rounded-xl border border-border bg-card p-4">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">RevPAR</h3>
              <p className="mt-1 text-2xl font-semibold" data-testid="revpar">
                {euro(res.data.revpar)}
              </p>
              <p className="text-xs text-muted-foreground">ricavo per notte disponibile</p>
            </article>
            <article className="rounded-xl border border-border bg-card p-4">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Ricavo camere</h3>
              <p className="mt-1 text-2xl font-semibold" data-testid="revenue">
                {euro(res.data.revenue)}
              </p>
              <p className="text-xs text-muted-foreground">
                {res.data.rooms} camere · {res.data.days} giorni
              </p>
            </article>
          </section>

          {pace.status <= 299 ? (
            <section className="rounded-xl border border-border bg-card p-4">
              <h3 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
                Pace e pickup (ultimi {pace.data.windowDays} giorni)
              </h3>
              <dl className="grid gap-4 sm:grid-cols-3">
                <div>
                  <dt className="text-xs text-muted-foreground">Occupazione on the books</dt>
                  <dd className="text-lg font-semibold" data-testid="pace-occupancy">
                    {(pace.data.onBooks.occupancy * 100).toFixed(1)}%
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Notti raccolte (pickup)</dt>
                  <dd className="text-lg font-semibold" data-testid="pace-pickup-nights">
                    {pace.data.pickup.roomNights}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Ricavo raccolto</dt>
                  <dd className="text-lg font-semibold" data-testid="pace-pickup-revenue">
                    {euro(pace.data.pickup.revenue)}
                  </dd>
                </div>
              </dl>
              <p className="mt-2 text-xs text-muted-foreground">
                Proiezione in sola lettura: nessun cambio prezzo automatico. Pickup = prenotazioni create dal{' '}
                {pace.data.pickup.since.slice(0, 10)}.
              </p>
            </section>
          ) : null}

          <section className="rounded-xl border border-border bg-card p-4">
            <h3 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted-foreground">Dettaglio per giorno</h3>
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="py-2">Data</th>
                  <th className="py-2">Notti vendute</th>
                  <th className="py-2">Ricavo</th>
                </tr>
              </thead>
              <tbody>
                {res.data.byDay.map((day) => (
                  <tr key={day.date} className="border-b border-border/60 last:border-0">
                    <td className="py-2">{day.date}</td>
                    <td className="py-2">{day.soldNights}</td>
                    <td className="py-2">{euro(day.revenue)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </>
      ) : null}

      <p className="text-sm text-muted-foreground">
        <Link className="underline" href="/reservations">
          Vai alle prenotazioni
        </Link>
      </p>
    </div>
  );
}
