import { apiFetch } from '@/lib/api';
import type { PublicAvailabilityDto, PublicHotelDto } from '@resmart/contracts';

import { bookRoom } from './actions';

function isoDay(offset: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}

export default async function PublicBookingPage({
  params,
  searchParams
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{
    from?: string;
    to?: string;
    confirmed?: string;
    error?: string;
    deposit?: string;
    balance?: string;
    cancelBy?: string;
    portal?: string;
  }>;
}) {
  const { slug } = await params;
  const sp = await searchParams;
  const from = sp.from ?? isoDay(7);
  const to = sp.to ?? isoDay(9);

  const [hotel, availability] = await Promise.all([
    apiFetch<PublicHotelDto>(`/public/hotels/${encodeURIComponent(slug)}`),
    apiFetch<PublicAvailabilityDto>(
      `/public/hotels/${encodeURIComponent(slug)}/availability?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`
    )
  ]);

  if (hotel.status !== 200) {
    return (
      <main className="mx-auto max-w-2xl p-8">
        <h1 className="text-2xl font-semibold">Struttura non trovata</h1>
        <p className="mt-2 text-muted-foreground">Controlla il link di prenotazione.</p>
      </main>
    );
  }

  const rooms = availability.status === 200 ? availability.data.rooms : [];
  const euro = (minor: number): string => (minor / 100).toFixed(2);

  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-6 p-8">
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{hotel.data.name}</h1>
        <p className="text-sm text-muted-foreground">Prenotazione diretta · {hotel.data.currency}</p>
      </header>

      {sp.confirmed ? (
        <p role="status" className="rounded-lg bg-success/10 px-3 py-2 text-sm text-success">
          Prenotazione registrata (riserva {sp.confirmed.slice(0, 8)}).
          {sp.deposit && Number(sp.deposit) > 0
            ? ` Caparra 30%: ${euro(Number(sp.deposit))} EUR da corrispondere online, saldo in struttura ${euro(Number(sp.balance))} EUR.`
            : ' Riceverai conferma dalla struttura.'}
          {sp.cancelBy ? ` Cancellazione gratuita fino al ${sp.cancelBy}.` : ''}
          {sp.portal ? (
            <>
              {' '}
              <a className="underline" href={`/stay/${sp.portal}`}>
                Gestisci il soggiorno
              </a>
            </>
          ) : null}
        </p>
      ) : null}
      {sp.error ? (
        <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {sp.error === 'unavailable'
            ? 'La camera non è più disponibile per queste date. Prova altre date.'
            : 'Dati non validi: controlla nome, email e date.'}
        </p>
      ) : null}

      <form method="get" className="flex flex-wrap items-end gap-3 rounded-xl border border-border bg-card p-4">
        <label className="flex flex-col gap-1 text-sm">
          Arrivo
          <input name="from" type="date" defaultValue={from} required className="rounded-lg border border-input px-3 py-2" />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Partenza
          <input name="to" type="date" defaultValue={to} required className="rounded-lg border border-input px-3 py-2" />
        </label>
        <button type="submit" className="rounded-lg border border-input px-4 py-2 hover:bg-muted">
          Verifica disponibilità
        </button>
      </form>

      <section className="flex flex-col gap-3">
        {rooms.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nessuna camera configurata.</p>
        ) : (
          rooms.map((room) => (
            <article key={room.roomId} className="rounded-xl border border-border bg-card p-4">
              <div className="flex items-baseline justify-between gap-4">
                <h2 className="text-lg font-medium">{room.name}</h2>
                <p className="text-sm">
                  {room.available && room.total ? (
                    <span className="font-semibold">{euro(room.total.amount)} {room.total.currency}</span>
                  ) : (
                    <span className="text-muted-foreground">
                      {room.reason === 'booked' ? 'occupata' : room.reason === 'held' ? 'in prenotazione' : room.reason === 'restricted' ? 'non vendibile per restrizioni' : 'non disponibile'}
                    </span>
                  )}
                </p>
              </div>

              {room.available ? (
                <form action={bookRoom} className="mt-3 flex flex-wrap items-end gap-3">
                  <input type="hidden" name="slug" value={slug} />
                  <input type="hidden" name="roomId" value={room.roomId} />
                  <input type="hidden" name="checkIn" value={from} />
                  <input type="hidden" name="checkOut" value={to} />
                  <label className="flex flex-col gap-1 text-sm">
                    Nome
                    <input name="guestName" required className="rounded-lg border border-input px-3 py-2" />
                  </label>
                  <label className="flex flex-col gap-1 text-sm">
                    Email
                    <input name="guestEmail" type="email" required className="rounded-lg border border-input px-3 py-2" />
                  </label>
                  <button type="submit" className="rounded-lg bg-primary px-4 py-2 text-primary-foreground hover:bg-primary/85">
                    Prenota
                  </button>
                </form>
              ) : null}
            </article>
          ))
        )}
      </section>
    </main>
  );
}
