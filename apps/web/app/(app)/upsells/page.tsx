import Link from 'next/link';

import type { FolioDto, ReservationDto, RoomDto, StayDto, UpsellOfferDto } from '@resmart/contracts';

import { createUpsellOffer, deactivateUpsellOffer, sellUpsell } from '@/app/actions';
import { FormAlert } from '@/components/form-alert';
import { PageHeader } from '@/components/page-header';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { apiFetch } from '@/lib/api';
import { nativeSelectClass } from '@/lib/ui';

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
      <PageHeader
        title="Upselling"
        description="Catalogo delle offerte accessorie per la reception. Ogni offerta ha un prezzo esplicito; la vendita addebita una sola volta il soggiorno in casa e resta tracciata sulla cassa."
      />

      {sp.error ? (
        <FormAlert>{ERROR_MESSAGE[sp.error] ?? ERROR_MESSAGE.invalid}</FormAlert>
      ) : null}
      {sp.sold ? (
        <p data-testid="upsell-sold" className="rounded-lg border border-success/30 bg-success/10 px-3 py-2 text-sm text-success">
          Offerta venduta: addebito registrato sulla cassa del soggiorno.
        </p>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Nuova offerta</CardTitle>
        </CardHeader>
        <CardContent>
          <form action={createUpsellOffer} className="grid gap-3 sm:grid-cols-3">
            <div className="flex flex-col gap-2 text-sm">
              <Label htmlFor="upsell-name">Nome offerta</Label>
              <Input id="upsell-name" name="name" required />
            </div>
            <div className="flex flex-col gap-2 text-sm">
              <Label htmlFor="upsell-price">Prezzo (EUR)</Label>
              <Input
                id="upsell-price"
                name="price"
                type="number"
                min="0.01"
                step="0.01"
                inputMode="decimal"
                required
              />
            </div>
            <div className="flex flex-col gap-2 text-sm sm:col-span-3">
              <Label htmlFor="upsell-description">Descrizione (facoltativa)</Label>
              <Input id="upsell-description" name="description" />
            </div>
            <Button type="submit" className="justify-self-start">
              Crea offerta
            </Button>
          </form>
        </CardContent>
      </Card>

      <section className="flex flex-col gap-3">
        <h3 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Catalogo</h3>
        {offerList.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nessuna offerta in catalogo.</p>
        ) : (
          <Card>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Offerta</TableHead>
                    <TableHead>Descrizione</TableHead>
                    <TableHead>Prezzo</TableHead>
                    <TableHead>Stato</TableHead>
                    <TableHead>Azioni</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {offerList.map((offer) => (
                    <TableRow key={offer.id} data-testid="upsell-offer">
                      <TableCell className="font-medium">{offer.name}</TableCell>
                      <TableCell className="text-muted-foreground">{offer.description ?? '—'}</TableCell>
                      <TableCell data-testid="upsell-offer-price">
                        {money(offer.price.amount, offer.price.currency)}
                      </TableCell>
                      <TableCell>{offer.active ? 'Attiva' : 'Ritirata'}</TableCell>
                      <TableCell>
                        {offer.active ? (
                          <form action={deactivateUpsellOffer}>
                            <input type="hidden" name="id" value={offer.id} />
                            <Button type="submit" variant="outline" size="sm">
                              Ritira
                            </Button>
                          </form>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        )}
      </section>

      <Card>
        <CardHeader>
          <CardTitle>Vendi a un soggiorno in casa</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <p className="text-sm text-muted-foreground">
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
              <div className="flex min-w-72 flex-col gap-2 text-sm">
                <Label htmlFor="upsell-stay">Soggiorno in casa (cassa aperta)</Label>
                <select id="upsell-stay" name="stayId" required className={nativeSelectClass}>
                  {sellable.map((stay) => (
                    <option key={stay.id} value={stay.id}>
                      {stayLabel(stay)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex min-w-56 flex-col gap-2 text-sm">
                <Label htmlFor="upsell-offer">Offerta</Label>
                <select id="upsell-offer" name="offerId" required className={nativeSelectClass}>
                  {activeOffers.map((offer) => (
                    <option key={offer.id} value={offer.id}>
                      {offer.name} · {money(offer.price.amount, offer.price.currency)}
                    </option>
                  ))}
                </select>
              </div>
              <Button type="submit">Vendi</Button>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
