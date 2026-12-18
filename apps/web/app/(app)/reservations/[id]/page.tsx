import Link from 'next/link';
import { notFound } from 'next/navigation';

import type { ReservationDto, ReservationPriceDto } from '@resmart/contracts';

import { FormAlert } from '@/components/form-alert';
import { PageHeader } from '@/components/page-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { apiFetch } from '@/lib/api';

const STATE_LABEL: Record<ReservationDto['state'], string> = {
  provisional: 'Provvisoria',
  confirmed: 'Confermata',
  cancelled: 'Annullata',
  no_show: 'No-show',
  completed: 'Completata'
};

const STATE_BADGE: Record<ReservationDto['state'], 'default' | 'secondary' | 'outline' | 'destructive'> = {
  provisional: 'secondary',
  confirmed: 'default',
  cancelled: 'outline',
  no_show: 'destructive',
  completed: 'outline'
};

function money(value: { amount: number; currency: string }): string {
  return `${(value.amount / 100).toFixed(2)} ${value.currency}`;
}

function formatInstant(iso: string): string {
  // Server-rendered in the property's own timezone would need the tenant zone;
  // the reservation exposes ISO instants, so show the UTC calendar date + time.
  return iso.replace('T', ' ').slice(0, 16);
}

/**
 * Reservation detail (FR-02-02/FR-02-09, T1.2): the frozen price snapshot,
 * night by night, is the record the hotel actually sold. The list only shows the
 * total; this page exposes the breakdown, payment status and cancellation terms.
 */
export default async function ReservationDetailPage({
  params
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const [reservation, price] = await Promise.all([
    apiFetch<ReservationDto>(`/reservations/${encodeURIComponent(id)}`),
    apiFetch<ReservationPriceDto>(`/reservations/${encodeURIComponent(id)}/price`)
  ]);

  if (reservation.status === 404) notFound();

  if (reservation.status !== 200) {
    return (
      <div className="flex flex-col gap-3" data-testid="reservation-detail">
        <div className="flex">
          <Button asChild variant="outline" size="sm">
            <Link href="/reservations">← Prenotazioni</Link>
          </Button>
        </div>
        <FormAlert>Prenotazione non leggibile (HTTP {reservation.status}).</FormAlert>
      </div>
    );
  }

  const r = reservation.data;
  const p = price.status === 200 ? price.data : null;
  const nights = p?.nights.length ?? 0;

  return (
    <div className="flex flex-col gap-6" data-testid="reservation-detail">
      <div className="flex flex-col gap-3">
        <div className="flex">
          <Button asChild variant="outline" size="sm">
            <Link href="/reservations">← Prenotazioni</Link>
          </Button>
        </div>
        <PageHeader
          title={r.guestName}
          description={`${r.roomName} · ${r.checkIn} → ${r.checkOut} · ${nights} ${nights === 1 ? 'notte' : 'notti'}`}
          actions={<Badge variant={STATE_BADGE[r.state]}>{STATE_LABEL[r.state]}</Badge>}
        />
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Prezzo congelato</CardTitle>
        </CardHeader>
        <CardContent>
          {p === null ? (
            <p className="text-sm text-muted-foreground">
              Nessuno snapshot di prezzo per questa prenotazione (riga precedente a T1.2) o prezzo non
              disponibile.
            </p>
          ) : (
            <div className="flex flex-col gap-4">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Notte</TableHead>
                    <TableHead>Piano</TableHead>
                    <TableHead className="text-right">Importo</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {p.nights.map((night) => (
                    <TableRow key={night.date} data-testid="night-row">
                      <TableCell>{night.date}</TableCell>
                      <TableCell className="text-muted-foreground">
                        {night.planId ? 'piano tariffario' : '—'}
                      </TableCell>
                      <TableCell className="text-right">{money(night.amount)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>

              <dl className="flex flex-col gap-1 text-sm">
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Subtotale notti</dt>
                  <dd data-testid="price-subtotal">{money(p.subtotal)}</dd>
                </div>
                {p.adjustments.map((line) => (
                  <div key={line.adjustmentId} className="flex justify-between" data-testid="adjustment-row">
                    <dt className="text-muted-foreground">
                      {line.name} <span className="text-muted-foreground">({line.detail})</span>
                    </dt>
                    <dd className={line.amount.amount < 0 ? 'text-success' : 'text-foreground'}>
                      {line.amount.amount > 0 ? '+' : ''}
                      {money(line.amount)}
                    </dd>
                  </div>
                ))}
                <div className="flex justify-between border-t border-border pt-2 text-base font-semibold">
                  <dt>Totale</dt>
                  <dd data-testid="price-total">{money(p.total)}</dd>
                </div>
              </dl>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="grid gap-4 text-sm sm:grid-cols-2">
          <div className="flex flex-col gap-1">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Pagamento</h3>
            {r.payment ? (
              <p>
                {r.payment.status === 'paid'
                  ? 'Saldato'
                  : r.payment.status === 'partially_paid'
                    ? `Parziale — pagato ${money(r.payment.paid)}, resta ${money(r.payment.due)}`
                    : 'Da pagare'}
              </p>
            ) : (
              <p className="text-muted-foreground">Nessun importo incassato.</p>
            )}
          </div>
          <div className="flex flex-col gap-1">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Cancellazione
            </h3>
            {r.cancellation ? (
              <p>
                Politica {r.cancellation.code} — gratis fino al {r.cancellation.deadline}, poi penale{' '}
                {money(r.cancellation.penalty)}.
              </p>
            ) : (
              <p className="text-muted-foreground">Nessuna politica registrata.</p>
            )}
          </div>
          <div className="flex flex-col gap-1">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Creata</h3>
            <p>{formatInstant(r.createdAt)}</p>
          </div>
          <div className="flex flex-col gap-1">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Portale ospite
            </h3>
            {r.portalToken ? (
              <Link href={`/stay/${r.portalToken}`} className="underline">
                Apri il portale dell&apos;ospite
              </Link>
            ) : (
              <p className="text-muted-foreground">Token non disponibile.</p>
            )}
          </div>
        </CardContent>
      </Card>

      {p ? (
        <p className="text-xs text-muted-foreground">
          Prezzo congelato{p.pricedAt ? ` il ${formatInstant(p.pricedAt)}` : ''}. Le notti sono la fonte di
          verità del venduto; una modifica successiva delle tariffe non le riscrive.
        </p>
      ) : null}
    </div>
  );
}
