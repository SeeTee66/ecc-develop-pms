import Link from 'next/link';
import { createReservation, updateReservationState } from '@/app/actions';
import { apiFetch } from '@/lib/api';
import type { AvailabilityDto, ReservationDto, RoomDto } from '@resmart/contracts';

const STATE_LABEL: Record<ReservationDto['state'], string> = {
  provisional: 'Provvisoria',
  confirmed: 'Confermata',
  cancelled: 'Annullata',
  no_show: 'No-show',
  completed: 'Completata'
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
      <section className="flex flex-col gap-3">
        <h2 className="text-xl font-semibold">Prenotazioni</h2>
        {sp.error ? (
          <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
            {sp.error === 'conflict'
              ? 'Camera non disponibile per le date richieste.'
              : sp.error === 'restricted'
                ? 'Soggiorno bloccato da una restrizione (min/max notti, chiusura o anticipo).'
                : 'Dati non validi: verifica camera, date e nome ospite.'}
          </p>
        ) : null}

        <form method="get" className="flex flex-wrap items-end gap-3 rounded-xl border border-stone-200 bg-white p-4">
          <label className="flex flex-col gap-1 text-sm">
            Dal
            <input name="from" type="date" defaultValue={sp.from} required className="rounded-lg border border-stone-300 px-3 py-2" />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Al
            <input name="to" type="date" defaultValue={sp.to} required className="rounded-lg border border-stone-300 px-3 py-2" />
          </label>
          <button type="submit" className="rounded-lg border border-stone-300 px-4 py-2 hover:bg-stone-100">
            Verifica disponibilità
          </button>
        </form>

        {availability ? (
          <div className="flex flex-wrap gap-2 text-sm">
            {availability.rooms.length === 0 ? (
              <span className="text-stone-500">Nessuna camera in struttura.</span>
            ) : (
              availability.rooms.map((r) => (
                <span
                  key={r.roomId}
                  className={`rounded-full px-3 py-1 ${r.sellable ? 'bg-emerald-100 text-emerald-800' : 'bg-stone-200 text-stone-600'}`}
                >
                  {r.name}: {r.sellable ? 'vendibile' : r.reason === 'booked' ? 'occupata' : r.reason === 'restricted' ? 'vincolata' : 'fuori servizio'}
                </span>
              ))
            )}
          </div>
        ) : null}
      </section>

      <section className="rounded-xl border border-stone-200 bg-white p-4">
        <h3 className="mb-3 text-sm font-semibold uppercase tracking-wide text-stone-500">Nuova prenotazione</h3>
        <form action={createReservation} className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1 text-sm">
            Camera
            <select name="roomId" required defaultValue={roomList[0]?.id ?? ''} className="min-w-40 rounded-lg border border-stone-300 px-3 py-2">
              {roomList.map((room) => (
                <option key={room.id} value={room.id}>
                  {room.name}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Check-in
            <input name="checkIn" type="date" defaultValue={sp.from} required className="rounded-lg border border-stone-300 px-3 py-2" />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Check-out
            <input name="checkOut" type="date" defaultValue={sp.to} required className="rounded-lg border border-stone-300 px-3 py-2" />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Ospite
            <input name="guestName" required placeholder="Mario Rossi" className="rounded-lg border border-stone-300 px-3 py-2" />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Email ospite (facoltativa)
            <input name="guestEmail" type="email" placeholder="ospite@example.com" className="rounded-lg border border-stone-300 px-3 py-2" />
          </label>
          <button type="submit" className="rounded-lg bg-stone-900 px-4 py-2 text-white hover:bg-stone-700">
            Prenota
          </button>
        </form>
      </section>

      <section className="overflow-x-auto rounded-xl border border-stone-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-stone-200 text-stone-500">
            <tr>
              <th className="px-4 py-3 font-medium">Ospite</th>
              <th className="px-4 py-3 font-medium">Camera</th>
              <th className="px-4 py-3 font-medium">Date</th>
              <th className="px-4 py-3 font-medium">Stato</th>
              <th className="px-4 py-3 font-medium">Totale</th>
              <th className="px-4 py-3 font-medium">Pagamento</th>
              <th className="px-4 py-3 font-medium">Azioni</th>
            </tr>
          </thead>
          <tbody>
            {list.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-6 text-center text-stone-500">
                  Nessuna prenotazione.
                </td>
              </tr>
            ) : (
              list.map((reservation) => (
                <tr key={reservation.id} className="border-b border-stone-100 last:border-0">
                  <td className="px-4 py-3 font-medium"><Link href={"/reservations/" + reservation.id} className="underline">{reservation.guestName}</Link></td>
                  <td className="px-4 py-3">{reservation.roomName}</td>
                  <td className="px-4 py-3">
                    {reservation.checkIn} → {reservation.checkOut}
                  </td>
                  <td className="px-4 py-3">{STATE_LABEL[reservation.state]}</td>
                  <td className="px-4 py-3">
                    {reservation.price ? `${(reservation.price.total.amount / 100).toFixed(2)} ${reservation.price.total.currency}` : '—'}
                  </td>
                  <td className="px-4 py-3">
                    {reservation.payment
                      ? reservation.payment.status === 'paid'
                        ? 'Saldato'
                        : reservation.payment.status === 'partially_paid'
                          ? `Caparra ${(reservation.payment.paid.amount / 100).toFixed(2)} · resta ${(reservation.payment.due.amount / 100).toFixed(2)}`
                          : 'Da pagare'
                      : '—'}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex gap-2">
                      {(NEXT_STEPS[reservation.state] ?? []).map((step) => (
                        <form key={step.to} action={updateReservationState}>
                          <input type="hidden" name="id" value={reservation.id} />
                          <input type="hidden" name="to" value={step.to} />
                          <input type="hidden" name="reason" value={`azione da interfaccia (${step.label})`} />
                          <button type="submit" className="rounded-lg border border-stone-300 px-2 py-1 hover:bg-stone-100">
                            {step.label}
                          </button>
                        </form>
                      ))}
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </section>
    </div>
  );
}
