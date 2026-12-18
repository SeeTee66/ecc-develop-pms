import { closeFolio, openFolio, postFolioMovement } from '@/app/actions';
import { apiFetch } from '@/lib/api';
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
      <section className="flex flex-col gap-2">
        <h2 className="text-xl font-semibold">Cassa</h2>
        <p className="text-sm text-muted-foreground">
          Una cassa per soggiorno. Le notti sono addebitate una sola volta dal prezzo venduto; incassi e addebiti
          extra si aggiungono al giornale; la cassa si chiude solo a saldo zero.
        </p>
        {sp.error ? (
          <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {sp.error === 'balance'
              ? 'La cassa non è in quadratura: il saldo deve essere zero per chiuderla.'
              : 'Operazione non riuscita: verifica importo, descrizione e cassa selezionata.'}
          </p>
        ) : null}
      </section>

      <section className="overflow-x-auto rounded-xl border border-border bg-card">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-border text-muted-foreground">
            <tr>
              <th className="px-4 py-3 font-medium">Soggiorno</th>
              <th className="px-4 py-3 font-medium">Camera</th>
              <th className="px-4 py-3 font-medium">Addebiti</th>
              <th className="px-4 py-3 font-medium">Incassi</th>
              <th className="px-4 py-3 font-medium">Saldo</th>
              <th className="px-4 py-3 font-medium">Stato</th>
              <th className="px-4 py-3 font-medium">Azioni</th>
            </tr>
          </thead>
          <tbody>
            {stayList.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-6 text-center text-muted-foreground">
                  Nessun soggiorno aperto.
                </td>
              </tr>
            ) : (
              stayList.map((stay) => {
                const folio = folioByStay.get(stay.id);
                const reservation = reservationById.get(stay.reservationId);
                return (
                  <tr key={stay.id} className="border-b border-border/60 last:border-0">
                    <td className="px-4 py-3 font-medium">{reservation?.guestName ?? stay.reservationId}</td>
                    <td className="px-4 py-3">{roomName.get(stay.roomId) ?? stay.roomId}</td>
                    <td className="px-4 py-3">{folio ? `${euro(folio.charges.amount)} EUR` : '—'}</td>
                    <td className="px-4 py-3">{folio ? `${euro(folio.payments.amount)} EUR` : '—'}</td>
                    <td className="px-4 py-3">{folio ? `${euro(folio.balance.amount)} EUR` : '—'}</td>
                    <td className="px-4 py-3">
                      {folio ? (folio.status === 'open' ? 'Aperta' : 'Chiusa') : 'Da aprire'}
                    </td>
                    <td className="px-4 py-3">
                      {!folio ? (
                        <form action={openFolio}>
                          <input type="hidden" name="stayId" value={stay.id} />
                          <button type="submit" className="rounded-lg border border-input px-2 py-1 hover:bg-muted">
                            Apri cassa
                          </button>
                        </form>
                      ) : folio.status === 'open' ? (
                        <div className="flex flex-col gap-2">
                          <form action={postFolioMovement} className="flex flex-wrap items-center gap-2">
                            <input type="hidden" name="folioId" value={folio.id} />
                            <select name="type" defaultValue="payment" className="rounded-lg border border-input px-2 py-1">
                              <option value="payment">Incasso</option>
                              <option value="charge">Addebito</option>
                            </select>
                            <input name="amount" type="number" min="0.01" step="0.01" required placeholder="0.00" className="w-24 rounded-lg border border-input px-2 py-1" />
                            <input name="description" required placeholder="descrizione" className="w-36 rounded-lg border border-input px-2 py-1" />
                            <button type="submit" className="rounded-lg border border-input px-2 py-1 hover:bg-muted">
                              Registra
                            </button>
                          </form>
                          <form action={closeFolio} className="flex flex-wrap items-center gap-2">
                            <input type="hidden" name="folioId" value={folio.id} />
                            <input name="reason" required placeholder="motivo chiusura" className="w-36 rounded-lg border border-input px-2 py-1" />
                            <button type="submit" className="rounded-lg bg-primary px-2 py-1 text-primary-foreground hover:bg-primary/85">
                              Chiudi cassa
                            </button>
                          </form>
                        </div>
                      ) : (
                        <span className="text-muted-foreground">Chiusa</span>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </section>

      {folioList.length > 0 ? (
        <section className="flex flex-col gap-3">
          <h3 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Giornale movimenti</h3>
          {folioList.map((folio) => (
            <div key={folio.id} className="rounded-xl border border-border bg-card p-4">
              <p className="mb-2 text-sm text-muted-foreground">
                Soggiorno {stayById.get(folio.stayId)?.reservationId ?? folio.stayId} · {folio.status === 'open' ? 'aperta' : 'chiusa'}
              </p>
              <table className="w-full text-left text-sm">
                <thead className="text-muted-foreground">
                  <tr>
                    <th className="py-1 font-medium">Tipo</th>
                    <th className="py-1 font-medium">Descrizione</th>
                    <th className="py-1 font-medium">Notte</th>
                    <th className="py-1 font-medium">Importo</th>
                  </tr>
                </thead>
                <tbody>
                  {folio.movements.map((movement) => (
                    <tr key={movement.id} className="border-t border-border/60">
                      <td className="py-1.5">{movement.type === 'charge' ? 'Addebito' : 'Incasso'}</td>
                      <td className="py-1.5">{movement.description}</td>
                      <td className="py-1.5">{movement.stayDate ?? '—'}</td>
                      <td className="py-1.5">
                        {movement.type === 'payment' ? '-' : ''}
                        {euro(movement.amount.amount)} EUR
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </section>
      ) : null}
    </div>
  );
}
