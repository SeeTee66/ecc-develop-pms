import { openStay, resolveRequest, updateStayState } from '@/app/actions';
import { apiFetch } from '@/lib/api';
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
      <section className="flex flex-col gap-2">
        <h2 className="text-xl font-semibold">Soggiorni (front-office)</h2>
        <p className="text-sm text-muted-foreground">
          Il soggiorno è distinto dalla prenotazione: si apre da una prenotazione confermata, poi si
          registra il check-in e il check-out.
        </p>
      </section>

      {sp.error ? (
        <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {sp.error === 'transition'
            ? 'Transizione non consentita per lo stato attuale del soggiorno.'
            : 'Operazione non riuscita: verifica la prenotazione selezionata.'}
        </p>
      ) : null}

      <section className="rounded-xl border border-border bg-card p-4">
        <h3 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted-foreground">Apri soggiorno</h3>
        {openable.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Nessuna prenotazione confermata senza soggiorno. Conferma una prenotazione per aprire un soggiorno.
          </p>
        ) : (
          <form action={openStay} className="flex flex-wrap items-end gap-3">
            <label className="flex min-w-72 flex-col gap-1 text-sm">
              Prenotazione confermata
              <select name="reservationId" required className="rounded-lg border border-input px-3 py-2">
                {openable.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.guestName} · {r.roomName} · {r.checkIn} → {r.checkOut}
                  </option>
                ))}
              </select>
            </label>
            <button type="submit" className="rounded-lg bg-primary px-4 py-2 text-primary-foreground hover:bg-primary/85">
              Apri soggiorno
            </button>
          </form>
        )}
      </section>

      <section className="overflow-x-auto rounded-xl border border-border bg-card">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-border text-muted-foreground">
            <tr>
              <th className="px-4 py-3 font-medium">Ospite</th>
              <th className="px-4 py-3 font-medium">Camera</th>
              <th className="px-4 py-3 font-medium">Stato</th>
              <th className="px-4 py-3 font-medium">Check-in / out</th>
              <th className="px-4 py-3 font-medium">Azioni</th>
            </tr>
          </thead>
          <tbody>
            {stayList.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-6 text-center text-muted-foreground">
                  Nessun soggiorno aperto.
                </td>
              </tr>
            ) : (
              stayList.map((stay) => {
                const step = NEXT_STEP[stay.state];
                return (
                  <tr key={stay.id} className="border-b border-border/60 last:border-0">
                    <td className="px-4 py-3 font-medium">{guestOf.get(stay.reservationId) ?? '—'}</td>
                    <td className="px-4 py-3">{roomName.get(stay.roomId) ?? '—'}</td>
                    <td className="px-4 py-3">{STATE_LABEL[stay.state]}</td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {stay.checkInAt ? new Date(stay.checkInAt).toISOString().slice(0, 16).replace('T', ' ') : '—'}
                      {' / '}
                      {stay.checkOutAt ? new Date(stay.checkOutAt).toISOString().slice(0, 16).replace('T', ' ') : '—'}
                    </td>
                    <td className="px-4 py-3">
                      {step ? (
                        <form action={updateStayState} className="flex flex-wrap items-center gap-2">
                          <input type="hidden" name="id" value={stay.id} />
                          <input type="hidden" name="to" value={step.to} />
                          <input
                            name="reason"
                            required
                            placeholder="motivo"
                            className="w-32 rounded-lg border border-input px-2 py-1"
                          />
                          <button type="submit" className="rounded-lg border border-input px-2 py-1 hover:bg-muted">
                            {step.label}
                          </button>
                        </form>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </section>

      <section className="rounded-xl border border-border bg-card p-4">
        <h3 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted-foreground">Richieste ospiti</h3>
        {requests.status > 299 ? (
          <p className="text-sm text-destructive">Richieste non disponibili.</p>
        ) : requests.data.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nessuna richiesta aperta.</p>
        ) : (
          <ul className="space-y-2 text-sm">
            {requests.data.map((request) => (
              <li key={request.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-2 last:border-0">
                <span>
                  {guestOf.get(request.reservationId) ?? request.reservationId.slice(0, 8)} · {request.kind}
                  {request.note ? ` — ${request.note}` : ''}
                </span>
                <span className="flex gap-2">
                  <form action={resolveRequest}>
                    <input type="hidden" name="id" value={request.id} />
                    <input type="hidden" name="status" value="done" />
                    <button type="submit" className="rounded-lg border border-input px-2 py-1 text-xs hover:bg-muted">
                      Gestita
                    </button>
                  </form>
                  <form action={resolveRequest}>
                    <input type="hidden" name="id" value={request.id} />
                    <input type="hidden" name="status" value="declined" />
                    <button type="submit" className="rounded-lg border border-input px-2 py-1 text-xs hover:bg-muted">
                      Rifiuta
                    </button>
                  </form>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
