import Link from 'next/link';

import type { FolioDto, ReservationDto, RoomDto, StayDto, UpsellOfferDto } from '@resmart/contracts';

import { createUpsellOffer, deactivateUpsellOffer, sellUpsell } from '@/app/actions';
import { apiFetch } from '@/lib/api';

function money(amount: number, currency: string): string {
  return `${(amount / 100).toFixed(2)} ${currency}`;
}

const ERROR_MESSAGE: Record<string, string> = {
  exists: 'Esiste già un’offerta con questo nome.',
  sold: 'Questa offerta è già stata venduta sul soggiorno selezionato.',
  folio: 'La cassa del soggiorno non è aperta: aprilo dalla pagina Cassa e riprova.',
  invalid: 'Operazione non riuscita: verifica nome, prezzo, soggiorno e offerta.'
};

export default async function UpsellsPage({
  searchParams
}: {
  searchParams: Promise<{ error?: string; sold?: string }>;
}) {
  const sp = await searchParams;
  const [offers, stays, reservations, rooms, folios] = await Promise.all([
    apiFetch<UpsellOfferDto[]>('/upsells'),
    apiFetch<StayDto[]>('/stays'),
    apiFetch<ReservationDto[]>('/reservations'),
    apiFetch<RoomDto[]>('/rooms'),
    apiFetch<FolioDto[]>('/folios')
  ]);

  const offerList = offers.status === 200 ? offers.data : [];
  const stayList = stays.status === 200 ? stays.data : [];
  const reservationById = new Map((reservations.status === 200 ? reservations.data : []).map((r) => [r.id, r]));
  const roomName = new Map((rooms.status === 200 ? rooms.data : []).map((r) => [r.id, r.name]));
  const openFolioByStay = new Map(
    (folios.status === 200 ? folios.data : []).filter((f) => f.status === 'open').map((f) => [f.stayId, f])
  );

  const activeOffers = offerList.filter((o) => o.active);
  // An upsell posts a charge on the folio: only in-house stays with an open
  // folio can receive one (T3.6; the API refuses the rest with a typed code).
  const sellable = stayList.filter((s) => s.state === 'in_house' && openFolioByStay.has(s.id));

  const stayLabel = (stay: StayDto): string => {
    const reservation = reservationById.get(stay.reservationId);
    const guest = reservation?.guestName ?? stay.reservationId;
    const room = roomName.get(stay.roomId) ?? stay.roomId;
    const dates = reservation ? ` · ${reservation.checkIn} → ${reservation.checkOut}` : '';
    return `${guest} · ${room}${dates}`;
  };

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        <h2 className="text-xl font-semibold">Upselling</h2>
        <p className="text-sm text-muted-foreground">
          Catalogo delle offerte accessorie per la reception. Ogni offerta ha un prezzo esplicito; la vendita
          addebita una sola volta il soggiorno in casa e resta tracciata sulla cassa.
        </p>
        {sp.error ? (
          <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {ERROR_MESSAGE[sp.error] ?? ERROR_MESSAGE.invalid}
          </p>
        ) : null}
        {sp.sold ? (
          <p data-testid="upsell-sold" className="rounded-lg bg-success/10 px-3 py-2 text-sm text-success">
            Offerta venduta: addebito registrato sulla cassa del soggiorno.
          </p>
        ) : null}
      </header>

      <section className="rounded-xl border border-border bg-card p-4">
        <h3 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted-foreground">Nuova offerta</h3>
        <form action={createUpsellOffer} className="grid gap-3 sm:grid-cols-3">
          <label className="flex flex-col gap-1 text-sm">
            Nome offerta
            <input name="name" required className="rounded-lg border border-input px-3 py-2" />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Prezzo (EUR)
            <input
              name="price"
              type="number"
              min="0.01"
              step="0.01"
              inputMode="decimal"
              required
              className="rounded-lg border border-input px-3 py-2"
            />
          </label>
          <label className="flex flex-col gap-1 text-sm sm:col-span-3">
            Descrizione (facoltativa)
            <input name="description" className="rounded-lg border border-input px-3 py-2" />
          </label>
          <button type="submit" className="justify-self-start rounded-lg bg-primary px-4 py-2 text-primary-foreground hover:bg-primary/85">
            Crea offerta
          </button>
        </form>
      </section>

      <section className="space-y-3">
        <h3 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Catalogo</h3>
        {offerList.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nessuna offerta in catalogo.</p>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-border bg-card">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 font-medium">Offerta</th>
                  <th className="px-4 py-3 font-medium">Descrizione</th>
                  <th className="px-4 py-3 font-medium">Prezzo</th>
                  <th className="px-4 py-3 font-medium">Stato</th>
                  <th className="px-4 py-3 font-medium">Azioni</th>
                </tr>
              </thead>
              <tbody>
                {offerList.map((offer) => (
                  <tr key={offer.id} data-testid="upsell-offer" className="border-b border-border/60 last:border-0">
                    <td className="px-4 py-3 font-medium">{offer.name}</td>
                    <td className="px-4 py-3 text-muted-foreground">{offer.description ?? '—'}</td>
                    <td className="px-4 py-3" data-testid="upsell-offer-price">
                      {money(offer.price.amount, offer.price.currency)}
                    </td>
                    <td className="px-4 py-3">{offer.active ? 'Attiva' : 'Ritirata'}</td>
                    <td className="px-4 py-3">
                      {offer.active ? (
                        <form action={deactivateUpsellOffer}>
                          <input type="hidden" name="id" value={offer.id} />
                          <button type="submit" className="rounded-lg border border-input px-2 py-1 hover:bg-muted">
                            Ritira
                          </button>
                        </form>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="rounded-xl border border-border bg-card p-4">
        <h3 className="mb-1 text-sm font-semibold uppercase tracking-wide text-muted-foreground">Vendi a un soggiorno in casa</h3>
        <p className="mb-3 text-sm text-muted-foreground">
          Serve un soggiorno con cassa aperta: l’addebito viene registrato sulla cassa e non può essere venduto due
          volte sullo stesso soggiorno.
        </p>
        {sellable.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Nessun soggiorno in casa con cassa aperta.{' '}
            <Link href="/cashiering" className="underline">
              Apri la cassa dalla pagina Cassa
            </Link>
            .
          </p>
        ) : activeOffers.length === 0 ? (
          <p className="text-sm text-muted-foreground">Crea prima un’offerta attiva nel catalogo.</p>
        ) : (
          <form action={sellUpsell} className="flex flex-wrap items-end gap-3">
            <label className="flex min-w-72 flex-col gap-1 text-sm">
              Soggiorno in casa (cassa aperta)
              <select name="stayId" required className="rounded-lg border border-input px-3 py-2">
                {sellable.map((stay) => (
                  <option key={stay.id} value={stay.id}>
                    {stayLabel(stay)}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex min-w-56 flex-col gap-1 text-sm">
              Offerta
              <select name="offerId" required className="rounded-lg border border-input px-3 py-2">
                {activeOffers.map((offer) => (
                  <option key={offer.id} value={offer.id}>
                    {offer.name} · {money(offer.price.amount, offer.price.currency)}
                  </option>
                ))}
              </select>
            </label>
            <button type="submit" className="rounded-lg bg-primary px-4 py-2 text-primary-foreground hover:bg-primary/85">
              Vendi
            </button>
          </form>
        )}
      </section>
    </div>
  );
}
