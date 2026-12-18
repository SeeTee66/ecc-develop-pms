import Link from 'next/link';

import { FormAlert } from '@/components/form-alert';
import { PageHeader } from '@/components/page-header';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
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
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Andamento commerciale"
        description="Occupazione, ADR e RevPAR sulle notti vendute (snapshot del prezzo di vendita), non sui listini attuali."
      />

      <Card>
        <CardContent className="flex flex-col gap-3">
          <form method="get" className="flex flex-wrap items-end gap-3 text-sm">
            <div className="flex flex-col gap-2">
              <Label htmlFor="analytics-from">Dal</Label>
              <Input id="analytics-from" name="from" type="date" defaultValue={from} />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="analytics-to">Al</Label>
              <Input id="analytics-to" name="to" type="date" defaultValue={to} />
            </div>
            <Button type="submit">Aggiorna</Button>
          </form>
          {res.status > 299 ? (
            <FormAlert>Intervallo non valido: scegli due date con la seconda successiva alla prima.</FormAlert>
          ) : null}
        </CardContent>
      </Card>

      {res.status <= 299 ? (
        <>
          <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Occupazione
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-2xl font-semibold" data-testid="occupancy">
                  {(res.data.occupancy * 100).toFixed(1)}%
                </p>
                <p className="text-xs text-muted-foreground">
                  {res.data.soldNights} di {res.data.availableNights} notti disponibili
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">ADR</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-2xl font-semibold" data-testid="adr">
                  {euro(res.data.adr)}
                </p>
                <p className="text-xs text-muted-foreground">ricavo medio per notte venduta</p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  RevPAR
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-2xl font-semibold" data-testid="revpar">
                  {euro(res.data.revpar)}
                </p>
                <p className="text-xs text-muted-foreground">ricavo per notte disponibile</p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Ricavo camere
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-2xl font-semibold" data-testid="revenue">
                  {euro(res.data.revenue)}
                </p>
                <p className="text-xs text-muted-foreground">
                  {res.data.rooms} camere · {res.data.days} giorni
                </p>
              </CardContent>
            </Card>
          </section>

          {pace.status <= 299 ? (
            <Card>
              <CardHeader>
                <CardTitle>Pace e pickup (ultimi {pace.data.windowDays} giorni)</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-2">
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
                <p className="text-xs text-muted-foreground">
                  Proiezione in sola lettura: nessun cambio prezzo automatico. Pickup = prenotazioni create dal{' '}
                  {pace.data.pickup.since.slice(0, 10)}.
                </p>
              </CardContent>
            </Card>
          ) : null}

          <Card>
            <CardHeader>
              <CardTitle>Dettaglio per giorno</CardTitle>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Data</TableHead>
                    <TableHead>Notti vendute</TableHead>
                    <TableHead>Ricavo</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {res.data.byDay.map((day) => (
                    <TableRow key={day.date}>
                      <TableCell>{day.date}</TableCell>
                      <TableCell>{day.soldNights}</TableCell>
                      <TableCell>{euro(day.revenue)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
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
