import { closeFolio, openFolio, postFolioMovement } from '@/app/actions';
import { FormAlert } from '@/components/form-alert';
import { PageHeader } from '@/components/page-header';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { apiFetch } from '@/lib/api';
import { nativeSelectClass } from '@/lib/ui';
import type { FolioDto, ReservationDto, RoomDto, StayDto } from '@resmart/contracts';

export default async function CashieringPage({
  searchParams
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const sp = await searchParams;
  const [folios, stays, reservations, rooms] = await Promise.all([
    apiFetch<FolioDto[]>('/folios'),
    apiFetch<StayDto[]>('/stays'),
    apiFetch<ReservationDto[]>('/reservations'),
    apiFetch<RoomDto[]>('/rooms')
  ]);

  const folioList = folios.status === 200 ? folios.data : [];
  const stayList = stays.status === 200 ? stays.data : [];
  const reservationList = reservations.status === 200 ? reservations.data : [];
  const roomList = rooms.status === 200 ? rooms.data : [];

  const roomName = new Map(roomList.map((r) => [r.id, r.name]));
  const reservationById = new Map(reservationList.map((r) => [r.id, r]));
  const stayById = new Map(stayList.map((s) => [s.id, s]));
  const folioByStay = new Map(folioList.map((f) => [f.stayId, f]));

  const euro = (minor: number): string => (minor / 100).toFixed(2);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Cassa"
        description="Una cassa per soggiorno. Le notti sono addebitate una sola volta dal prezzo venduto; incassi e addebiti extra si aggiungono al giornale; la cassa si chiude solo a saldo zero."
      />

      {sp.error ? (
        <FormAlert>
          {sp.error === 'balance'
            ? 'La cassa non è in quadratura: il saldo deve essere zero per chiuderla.'
            : 'Operazione non riuscita: verifica importo, descrizione e cassa selezionata.'}
        </FormAlert>
      ) : null}

      <Card>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Soggiorno</TableHead>
                <TableHead>Camera</TableHead>
                <TableHead>Addebiti</TableHead>
                <TableHead>Incassi</TableHead>
                <TableHead>Saldo</TableHead>
                <TableHead>Stato</TableHead>
                <TableHead>Azioni</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {stayList.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} className="h-20 text-center text-muted-foreground">
                    Nessun soggiorno aperto.
                  </TableCell>
                </TableRow>
              ) : (
                stayList.map((stay) => {
                  const folio = folioByStay.get(stay.id);
                  const reservation = reservationById.get(stay.reservationId);
                  return (
                    <TableRow key={stay.id}>
                      <TableCell className="font-medium">{reservation?.guestName ?? stay.reservationId}</TableCell>
                      <TableCell>{roomName.get(stay.roomId) ?? stay.roomId}</TableCell>
                      <TableCell>{folio ? `${euro(folio.charges.amount)} EUR` : '—'}</TableCell>
                      <TableCell>{folio ? `${euro(folio.payments.amount)} EUR` : '—'}</TableCell>
                      <TableCell>{folio ? `${euro(folio.balance.amount)} EUR` : '—'}</TableCell>
                      <TableCell>{folio ? (folio.status === 'open' ? 'Aperta' : 'Chiusa') : 'Da aprire'}</TableCell>
                      <TableCell>
                        {!folio ? (
                          <form action={openFolio}>
                            <input type="hidden" name="stayId" value={stay.id} />
                            <Button type="submit" variant="outline" size="sm">
                              Apri cassa
                            </Button>
                          </form>
                        ) : folio.status === 'open' ? (
                          <div className="flex flex-col gap-2">
                            <form action={postFolioMovement} className="flex flex-wrap items-center gap-2">
                              <input type="hidden" name="folioId" value={folio.id} />
                              <select name="type" defaultValue="payment" className={`${nativeSelectClass} w-32`}>
                                <option value="payment">Incasso</option>
                                <option value="charge">Addebito</option>
                              </select>
                              <Input
                                name="amount"
                                type="number"
                                min="0.01"
                                step="0.01"
                                required
                                placeholder="0.00"
                                className="w-24"
                              />
                              <Input name="description" required placeholder="descrizione" className="w-36" />
                              <Button type="submit" variant="outline" size="sm">
                                Registra
                              </Button>
                            </form>
                            <form action={closeFolio} className="flex flex-wrap items-center gap-2">
                              <input type="hidden" name="folioId" value={folio.id} />
                              <Input name="reason" required placeholder="motivo chiusura" className="w-36" />
                              <Button type="submit" size="sm">
                                Chiudi cassa
                              </Button>
                            </form>
                          </div>
                        ) : (
                          <span className="text-muted-foreground">Chiusa</span>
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

      {folioList.length > 0 ? (
        <section className="flex flex-col gap-3">
          <h3 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
            Giornale movimenti
          </h3>
          {folioList.map((folio) => (
            <Card key={folio.id}>
              <CardHeader>
                <CardTitle className="text-sm font-medium text-muted-foreground">
                  Soggiorno {stayById.get(folio.stayId)?.reservationId ?? folio.stayId} ·{' '}
                  {folio.status === 'open' ? 'aperta' : 'chiusa'}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Tipo</TableHead>
                      <TableHead>Descrizione</TableHead>
                      <TableHead>Notte</TableHead>
                      <TableHead>Importo</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {folio.movements.map((movement) => (
                      <TableRow key={movement.id}>
                        <TableCell>{movement.type === 'charge' ? 'Addebito' : 'Incasso'}</TableCell>
                        <TableCell>{movement.description}</TableCell>
                        <TableCell>{movement.stayDate ?? '—'}</TableCell>
                        <TableCell>
                          {movement.type === 'payment' ? '-' : ''}
                          {euro(movement.amount.amount)} EUR
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          ))}
        </section>
      ) : null}
    </div>
  );
}
