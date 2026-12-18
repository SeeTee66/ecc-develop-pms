import { apiFetch } from '@/lib/api';
import type { PublicAvailabilityDto, PublicHotelDto } from '@resmart/contracts';
import { FormAlert } from '@/components/form-alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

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
        <p role="status" className="rounded-lg border border-success/30 bg-success/10 px-3 py-2 text-sm text-success">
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
        <FormAlert>
          {sp.error === 'unavailable'
            ? 'La camera non è più disponibile per queste date. Prova altre date.'
            : 'Dati non validi: controlla nome, email e date.'}
        </FormAlert>
      ) : null}

      <Card>
        <CardContent>
          <form method="get" className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-2 text-sm">
              <Label htmlFor="public-from">Arrivo</Label>
              <Input id="public-from" name="from" type="date" defaultValue={from} required />
            </div>
            <div className="flex flex-col gap-2 text-sm">
              <Label htmlFor="public-to">Partenza</Label>
              <Input id="public-to" name="to" type="date" defaultValue={to} required />
            </div>
            <Button type="submit" variant="outline">
              Verifica disponibilità
            </Button>
          </form>
        </CardContent>
      </Card>

      <section className="flex flex-col gap-3">
        {rooms.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nessuna camera configurata.</p>
        ) : (
          rooms.map((room) => (
            <article key={room.roomId}>
              <Card>
                <CardContent className="flex flex-col gap-3">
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
                    <form action={bookRoom} className="flex flex-wrap items-end gap-3">
                      <input type="hidden" name="slug" value={slug} />
                      <input type="hidden" name="roomId" value={room.roomId} />
                      <input type="hidden" name="checkIn" value={from} />
                      <input type="hidden" name="checkOut" value={to} />
                      <div className="flex flex-col gap-2 text-sm">
                        <Label htmlFor={`public-guest-name-${room.roomId}`}>Nome</Label>
                        <Input id={`public-guest-name-${room.roomId}`} name="guestName" required />
                      </div>
                      <div className="flex flex-col gap-2 text-sm">
                        <Label htmlFor={`public-guest-email-${room.roomId}`}>Email</Label>
                        <Input id={`public-guest-email-${room.roomId}`} name="guestEmail" type="email" required />
                      </div>
                      <Button type="submit">Prenota</Button>
                    </form>
                  ) : null}
                </CardContent>
              </Card>
            </article>
          ))
        )}
      </section>
    </main>
  );
}
