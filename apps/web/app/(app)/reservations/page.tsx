import Link from 'next/link';

import type { AvailabilityDto, ReservationDto, RoomDto } from '@resmart/contracts';

import { createReservation, updateReservationState } from '@/app/actions';
import { FormAlert } from '@/components/form-alert';
import { PageHeader } from '@/components/page-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { apiFetch } from '@/lib/api';
import { nativeSelectClass } from '@/lib/ui';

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

const NEXT_STEPS: Partial<Record<ReservationDto['state'], { to: ReservationDto['state']; label: string }[]>> = {
  provisional: [
    { to: 'confirmed', label: 'Conferma' },
    { to: 'cancelled', label: 'Annulla' }
  ],
  confirmed: [
    { to: 'no_show', label: 'No-show' },
    { to: 'cancelled', label: 'Annulla' }
  ]
};

export default async function ReservationsPage({
  searchParams
}: {
  searchParams: Promise<{ from?: string; to?: string; error?: string }>;
}) {
  const sp = await searchParams;
  const [reservations, rooms] = await Promise.all([
    apiFetch<ReservationDto[]>('/reservations'),
    apiFetch<RoomDto[]>('/rooms')
  ]);

  const list = reservations.status === 200 ? reservations.data : [];
  const roomList = rooms.status === 200 ? rooms.data : [];

  let availability: AvailabilityDto | null = null;
  if (sp.from && sp.to) {
    const av = await apiFetch<AvailabilityDto>(
      `/availability?from=${encodeURIComponent(sp.from)}&to=${encodeURIComponent(sp.to)}`
    );
    availability = av.status === 200 ? av.data : null;
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Prenotazioni" description="Disponibilità, nuova prenotazione e stati delle prenotazioni." />

      {sp.error ? (
        <FormAlert>
          {sp.error === 'conflict'
            ? 'Camera non disponibile per le date richieste.'
            : sp.error === 'restricted'
              ? 'Soggiorno bloccato da una restrizione (min/max notti, chiusura o anticipo).'
              : 'Dati non validi: verifica camera, date e nome ospite.'}
        </FormAlert>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Verifica disponibilità</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <form method="get" className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-2">
              <Label htmlFor="availability-from">Dal</Label>
              <Input id="availability-from" name="from" type="date" defaultValue={sp.from} required />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="availability-to">Al</Label>
              <Input id="availability-to" name="to" type="date" defaultValue={sp.to} required />
            </div>
            <Button type="submit" variant="outline">
              Verifica disponibilità
            </Button>
          </form>

          {availability ? (
            <div className="flex flex-wrap gap-2 text-sm">
              {availability.rooms.length === 0 ? (
                <span className="text-muted-foreground">Nessuna camera in struttura.</span>
              ) : (
                availability.rooms.map((r) => (
                  <Badge key={r.roomId} variant={r.sellable ? 'default' : 'secondary'}>
                    {r.name}:{' '}
                    {r.sellable
                      ? 'vendibile'
                      : r.reason === 'booked'
                        ? 'occupata'
                        : r.reason === 'restricted'
                          ? 'vincolata'
                          : 'fuori servizio'}
                  </Badge>
                ))
              )}
            </div>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Nuova prenotazione</CardTitle>
        </CardHeader>
        <CardContent>
          <form action={createReservation} className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-2">
              <Label htmlFor="reservation-room">Camera</Label>
              <select
                id="reservation-room"
                name="roomId"
                required
                defaultValue={roomList[0]?.id ?? ''}
                className={`${nativeSelectClass} min-w-40`}
              >
                {roomList.map((room) => (
                  <option key={room.id} value={room.id}>
                    {room.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="reservation-checkin">Check-in</Label>
              <Input id="reservation-checkin" name="checkIn" type="date" defaultValue={sp.from} required />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="reservation-checkout">Check-out</Label>
              <Input id="reservation-checkout" name="checkOut" type="date" defaultValue={sp.to} required />
            </div>
            <div className="flex min-w-44 flex-col gap-2">
              <Label htmlFor="reservation-guest">Ospite</Label>
              <Input id="reservation-guest" name="guestName" required placeholder="Mario Rossi" />
            </div>
            <div className="flex min-w-56 flex-col gap-2">
              <Label htmlFor="reservation-email">Email ospite (facoltativa)</Label>
              <Input id="reservation-email" name="guestEmail" type="email" placeholder="ospite@example.com" />
            </div>
            <Button type="submit">Prenota</Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Elenco prenotazioni</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Ospite</TableHead>
                <TableHead>Camera</TableHead>
                <TableHead>Date</TableHead>
                <TableHead>Stato</TableHead>
                <TableHead>Totale</TableHead>
                <TableHead>Pagamento</TableHead>
                <TableHead>Azioni</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} className="h-20 text-center text-muted-foreground">
                    Nessuna prenotazione.
                  </TableCell>
                </TableRow>
              ) : (
                list.map((reservation) => (
                  <TableRow key={reservation.id}>
                    <TableCell className="font-medium">
                      <Link href={'/reservations/' + reservation.id} className="underline-offset-4 hover:underline">
                        {reservation.guestName}
                      </Link>
                    </TableCell>
                    <TableCell>{reservation.roomName}</TableCell>
                    <TableCell>
                      {reservation.checkIn} → {reservation.checkOut}
                    </TableCell>
                    <TableCell>
                      <Badge variant={STATE_BADGE[reservation.state]}>{STATE_LABEL[reservation.state]}</Badge>
                    </TableCell>
                    <TableCell>
                      {reservation.price
                        ? `${(reservation.price.total.amount / 100).toFixed(2)} ${reservation.price.total.currency}`
                        : '—'}
                    </TableCell>
                    <TableCell>
                      {reservation.payment
                        ? reservation.payment.status === 'paid'
                          ? 'Saldato'
                          : reservation.payment.status === 'partially_paid'
                            ? `Caparra ${(reservation.payment.paid.amount / 100).toFixed(2)} · resta ${(reservation.payment.due.amount / 100).toFixed(2)}`
                            : 'Da pagare'
                        : '—'}
                    </TableCell>
                    <TableCell>
                      <div className="flex gap-2">
                        {(NEXT_STEPS[reservation.state] ?? []).map((step) => (
                          <form key={step.to} action={updateReservationState}>
                            <input type="hidden" name="id" value={reservation.id} />
                            <input type="hidden" name="to" value={step.to} />
                            <input type="hidden" name="reason" value={`azione da interfaccia (${step.label})`} />
                            <Button type="submit" variant="outline" size="sm">
                              {step.label}
                            </Button>
                          </form>
                        ))}
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
