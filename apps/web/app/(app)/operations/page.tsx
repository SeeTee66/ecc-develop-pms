import { apiFetch } from '@/lib/api';
import { PageHeader } from '@/components/page-header';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

interface OperationsReportDto {
  from: string;
  to: string;
  housekeeping: {
    total: number;
    pending: number;
    inProgress: number;
    done: number;
    avgCompletionHours: number | null;
    byAssignee: { userId: string | null; name: string; done: number }[];
  };
  forecast: {
    horizonDays: number;
    bookedNights: number;
    projectedNightsLow: number;
    projectedNightsHigh: number;
    availableNights: number;
    method: string;
    generatedAt: string;
    byDay: { date: string; bookedNights: number; lowNights: number; highNights: number; availableNights: number }[];
  };
  segments: { segment: 'direct' | 'booking_engine' | 'group'; reservations: number; roomNights: number; revenue: { amount: number; currency: string } }[];
}

const SEGMENT_LABEL: Record<string, string> = {
  direct: 'Diretta',
  booking_engine: 'Booking engine',
  group: 'Gruppo / contratto'
};

function money(amount: number, currency: string): string {
  return `${(amount / 100).toFixed(2)} ${currency}`;
}

export default async function OperationsPage({
  searchParams
}: {
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  const sp = await searchParams;
  const from = sp.from ?? '';
  const to = sp.to ?? '';
  const report = from && to ? await apiFetch<OperationsReportDto>(`/operations/reports?from=${from}&to=${to}`) : null;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Report operativi"
        description="Housekeeping, forecast di occupazione e segmenti. Prenotato e stimato restano separati; i segmenti derivano dai legami reali (contratto di gruppo, booking engine, inserimento diretto), non da campi inventati."
      />

      <Card>
        <CardContent>
          <form method="get" className="flex flex-wrap items-end gap-3 text-sm">
            <div className="flex flex-col gap-2">
              <Label htmlFor="operations-from">Dal</Label>
              <Input id="operations-from" name="from" type="date" defaultValue={from} required />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="operations-to">Al</Label>
              <Input id="operations-to" name="to" type="date" defaultValue={to} required />
            </div>
            <Button type="submit">Calcola</Button>
          </form>
        </CardContent>
      </Card>

      {!report ? (
        <p className="text-sm text-muted-foreground">Scegli un intervallo per calcolare i report.</p>
      ) : report.status > 299 ? (
        <p className="text-sm text-destructive">Report non disponibile: intervallo non valido.</p>
      ) : (
        <>
          <Card>
            <CardHeader>
              <CardTitle>Housekeeping</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <p className="text-sm text-foreground/80">
                Attività create nel periodo: <strong data-testid="operations-hk-total">{report.data.housekeeping.total}</strong> · completate:{' '}
                <strong data-testid="operations-hk-done">{report.data.housekeeping.done}</strong> · in corso:{' '}
                {report.data.housekeeping.inProgress} · da fare: {report.data.housekeeping.pending} · tempo medio di chiusura:{' '}
                {report.data.housekeeping.avgCompletionHours === null ? '—' : `${report.data.housekeeping.avgCompletionHours} h`}
              </p>
              {report.data.housekeeping.byAssignee.length > 0 ? (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Assegnatario</TableHead>
                      <TableHead>Completate</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {report.data.housekeeping.byAssignee.map((row) => (
                      <TableRow key={row.userId ?? 'none'}>
                        <TableCell>{row.name}</TableCell>
                        <TableCell>{row.done}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              ) : null}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Forecast occupazione</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <p className="text-sm text-foreground/80">
                Prenotate: <strong data-testid="operations-forecast-booked">{report.data.forecast.bookedNights}</strong> notti su{' '}
                {report.data.forecast.availableNights} disponibili · proiezione{' '}
                <strong data-testid="operations-forecast-high">{report.data.forecast.projectedNightsHigh}</strong> (intervallo{' '}
                {report.data.forecast.projectedNightsLow}–{report.data.forecast.projectedNightsHigh}).
              </p>
              <p className="text-xs text-muted-foreground">{report.data.forecast.method}</p>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Data</TableHead>
                    <TableHead>Prenotate</TableHead>
                    <TableHead>Stima bassa</TableHead>
                    <TableHead>Stima alta</TableHead>
                    <TableHead>Disponibili</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {report.data.forecast.byDay.map((day) => (
                    <TableRow key={day.date}>
                      <TableCell>{day.date}</TableCell>
                      <TableCell>{day.bookedNights}</TableCell>
                      <TableCell>{day.lowNights}</TableCell>
                      <TableCell>{day.highNights}</TableCell>
                      <TableCell>{day.availableNights}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Segmenti</CardTitle>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Segmento</TableHead>
                    <TableHead>Prenotazioni</TableHead>
                    <TableHead>Notti</TableHead>
                    <TableHead>Ricavo</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {report.data.segments.map((segment) => (
                    <TableRow key={segment.segment} data-testid={`operations-segment-${segment.segment}`}>
                      <TableCell>{SEGMENT_LABEL[segment.segment]}</TableCell>
                      <TableCell>{segment.reservations}</TableCell>
                      <TableCell>{segment.roomNights}</TableCell>
                      <TableCell>{money(segment.revenue.amount, segment.revenue.currency)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
