import { openStay, resolveRequest, updateStayState } from '@/app/actions';
import { FormAlert } from '@/components/form-alert';
import { PageHeader } from '@/components/page-header';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { apiFetch } from '@/lib/api';
import { nativeSelectClass } from '@/lib/ui';
import type { ReservationDto, RoomDto, StayDto } from '@resmart/contracts';

const STATE_LABEL: Record<StayDto['state'], string> = {
  awaiting: 'In attesa',
  in_house: 'In casa',
  finished: 'Terminato'
};

const NEXT_STEP: Partial<Record<StayDto['state'], { to: StayDto['state']; label: string }>> = {
  awaiting: { to: 'in_house', label: 'Check-in' },
  in_house: { to: 'finished', label: 'Check-out' }
};

export default async function StaysPage({
  searchParams
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const sp = await searchParams;
  const [stays, reservations, rooms, requests] = await Promise.all([
    apiFetch<StayDto[]>('/stays'),
    apiFetch<ReservationDto[]>('/reservations'),
    apiFetch<RoomDto[]>('/rooms'),
    apiFetch<{ id: string; reservationId: string; kind: string; note: string | null }[]>('/requests')
  ]);

  const stayList = stays.status === 200 ? stays.data : [];
  const roomName = new Map((rooms.status === 200 ? rooms.data : []).map((r) => [r.id, r.name]));
  const stayReservations = new Set(stayList.map((s) => s.reservationId));

  // A stay can only be opened from a confirmed reservation, once per reservation.
  const openable = (reservations.status === 200 ? reservations.data : []).filter(
    (r) => r.state === 'confirmed' && !stayReservations.has(r.id)
  );

  const guestOf = new Map(
    (reservations.status === 200 ? reservations.data : []).map((r) => [r.id, r.guestName])
  );

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Soggiorni (front-office)"
        description="Il soggiorno è distinto dalla prenotazione: si apre da una prenotazione confermata, poi si registra il check-in e il check-out."
      />

      {sp.error ? (
        <FormAlert>
          {sp.error === 'transition'
            ? 'Transizione non consentita per lo stato attuale del soggiorno.'
            : 'Operazione non riuscita: verifica la prenotazione selezionata.'}
        </FormAlert>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Apri soggiorno</CardTitle>
        </CardHeader>
        <CardContent>
          {openable.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Nessuna prenotazione confermata senza soggiorno. Conferma una prenotazione per aprire un soggiorno.
            </p>
          ) : (
            <form action={openStay} className="flex flex-wrap items-end gap-3">
              <div className="flex min-w-72 flex-col gap-2">
                <Label htmlFor="stay-reservation">Prenotazione confermata</Label>
                <select
                  id="stay-reservation"
                  name="reservationId"
                  required
                  className={nativeSelectClass}
                >
                  {openable.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.guestName} · {r.roomName} · {r.checkIn} → {r.checkOut}
                    </option>
                  ))}
                </select>
              </div>
              <Button type="submit">Apri soggiorno</Button>
            </form>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Ospite</TableHead>
                <TableHead>Camera</TableHead>
                <TableHead>Stato</TableHead>
                <TableHead>Check-in / out</TableHead>
                <TableHead>Azioni</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {stayList.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} className="h-20 text-center text-muted-foreground">
                    Nessun soggiorno aperto.
                  </TableCell>
                </TableRow>
              ) : (
                stayList.map((stay) => {
                  const step = NEXT_STEP[stay.state];
                  return (
                    <TableRow key={stay.id}>
                      <TableCell className="font-medium">{guestOf.get(stay.reservationId) ?? '—'}</TableCell>
                      <TableCell>{roomName.get(stay.roomId) ?? '—'}</TableCell>
                      <TableCell>{STATE_LABEL[stay.state]}</TableCell>
                      <TableCell className="text-muted-foreground">
                        {stay.checkInAt ? new Date(stay.checkInAt).toISOString().slice(0, 16).replace('T', ' ') : '—'}
                        {' / '}
                        {stay.checkOutAt ? new Date(stay.checkOutAt).toISOString().slice(0, 16).replace('T', ' ') : '—'}
                      </TableCell>
                      <TableCell>
                        {step ? (
                          <form action={updateStayState} className="flex flex-wrap items-center gap-2">
                            <input type="hidden" name="id" value={stay.id} />
                            <input type="hidden" name="to" value={step.to} />
                            <Input name="reason" required placeholder="motivo" className="w-32" />
                            <Button type="submit" variant="outline" size="sm">
                              {step.label}
                            </Button>
                          </form>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Richieste ospiti</CardTitle>
        </CardHeader>
        <CardContent>
          {requests.status > 299 ? (
            <p className="text-sm text-destructive">Richieste non disponibili.</p>
          ) : requests.data.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nessuna richiesta aperta.</p>
          ) : (
            <ul className="space-y-2 text-sm">
              {requests.data.map((request) => (
                <li
                  key={request.id}
                  className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-2 last:border-0"
                >
                  <span>
                    {guestOf.get(request.reservationId) ?? request.reservationId.slice(0, 8)} · {request.kind}
                    {request.note ? ` — ${request.note}` : ''}
                  </span>
                  <span className="flex gap-2">
                    <form action={resolveRequest}>
                      <input type="hidden" name="id" value={request.id} />
                      <input type="hidden" name="status" value="done" />
                      <Button type="submit" variant="outline" size="xs">
                        Gestita
                      </Button>
                    </form>
                    <form action={resolveRequest}>
                      <input type="hidden" name="id" value={request.id} />
                      <input type="hidden" name="status" value="declined" />
                      <Button type="submit" variant="outline" size="xs">
                        Rifiuta
                      </Button>
                    </form>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
