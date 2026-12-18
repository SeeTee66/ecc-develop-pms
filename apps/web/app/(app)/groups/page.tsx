import { apiFetch } from '@/lib/api';
import { createGroupBlock, pickupGroupRoom, releaseGroupBlock } from '@/app/actions';
import { FormAlert } from '@/components/form-alert';
import { PageHeader } from '@/components/page-header';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { nativeSelectClass } from '@/lib/ui';

interface GroupBlockDto {
  id: string;
  name: string;
  companyName: string | null;
  contactName: string | null;
  checkIn: string;
  checkOut: string;
  cutoffDate: string;
  rate: { amount: number; currency: string } | null;
  status: 'open' | 'released';
  roomNights: number;
  pickup: { reservations: number; roomNights: number };
  rooms: { roomId: string; roomName: string; from: string; to: string }[];
  releaseReason: string | null;
}

interface RoomDto {
  id: string;
  name: string;
}

function money(amount: number, currency: string): string {
  return `${(amount / 100).toFixed(2)} ${currency}`;
}

export default async function GroupsPage({
  searchParams
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const sp = await searchParams;
  const [blocks, rooms] = await Promise.all([
    apiFetch<GroupBlockDto[]>('/groups'),
    apiFetch<RoomDto[]>('/rooms')
  ]);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Gruppi e allotment"
        description="Un contratto di gruppo tiene bloccate le camere scelte. Il ritiro di una camera crea una prenotazione confermata alle condizioni del contratto e libera solo le notti non ritirate: nessuna notte viene contata due volte."
      />

      {sp.error ? (
        <FormAlert>
          Operazione non riuscita: risorse già vendute, blocco sovrapposto o dati non validi.
        </FormAlert>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Nuovo contratto di gruppo</CardTitle>
        </CardHeader>
        <CardContent>
          <form action={createGroupBlock} className="grid gap-3 sm:grid-cols-3">
            <div className="flex flex-col gap-2 text-sm">
              <Label htmlFor="group-name">Nome gruppo</Label>
              <Input id="group-name" name="name" required />
            </div>
            <div className="flex flex-col gap-2 text-sm">
              <Label htmlFor="group-company">Azienda</Label>
              <Input id="group-company" name="companyName" />
            </div>
            <div className="flex flex-col gap-2 text-sm">
              <Label htmlFor="group-rate">Tariffa concordata (EUR/notte, facoltativa)</Label>
              <Input id="group-rate" name="rate" type="number" min="0" step="1" inputMode="numeric" />
            </div>
            <div className="flex flex-col gap-2 text-sm">
              <Label htmlFor="group-checkin">Arrivo</Label>
              <Input id="group-checkin" name="checkIn" type="date" required />
            </div>
            <div className="flex flex-col gap-2 text-sm">
              <Label htmlFor="group-checkout">Partenza</Label>
              <Input id="group-checkout" name="checkOut" type="date" required />
            </div>
            <div className="flex flex-col gap-2 text-sm">
              <Label htmlFor="group-cutoff">
                Cutoff (rilascio automatico delle notti non ritirate entro questa data)
              </Label>
              <Input id="group-cutoff" name="cutoffDate" type="date" />
            </div>
            <div className="flex flex-col gap-2 text-sm sm:col-span-3">
              <Label htmlFor="group-rooms">Camere da bloccare</Label>
              <select id="group-rooms" name="roomIds" multiple required className={`${nativeSelectClass} min-h-24`}>
                {rooms.data.map((room) => (
                  <option key={room.id} value={room.id}>
                    {room.name}
                  </option>
                ))}
              </select>
            </div>
            <Button type="submit" className="justify-self-start">
              Crea contratto
            </Button>
          </form>
        </CardContent>
      </Card>

      <section className="flex flex-col gap-3">
        <h3 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Contratti</h3>
        {blocks.status > 299 ? (
          <p className="text-sm text-destructive">Elenco non disponibile.</p>
        ) : blocks.data.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nessun contratto di gruppo.</p>
        ) : (
          blocks.data.map((block) => (
            <Card key={block.id} data-testid="group-block">
              <CardHeader>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div>
                    <CardTitle>{block.name}</CardTitle>
                    <p className="text-sm text-muted-foreground">
                      {block.companyName ?? '—'} · {block.checkIn} → {block.checkOut} · cutoff {block.cutoffDate}
                      {block.rate ? ` · ${money(block.rate.amount, block.rate.currency)}/notte` : ' · tariffe correnti'}
                    </p>
                  </div>
                  <span className="text-sm text-muted-foreground">
                    {block.status === 'open' ? 'Aperto' : 'Rilasciato'} ·{' '}
                    <strong data-testid="group-room-nights">{block.roomNights}</strong> notti bloccate ·{' '}
                    <strong data-testid="group-pickup-nights">{block.pickup.roomNights}</strong> ritirate (
                    {block.pickup.reservations} prenotazioni)
                  </span>
                </div>
              </CardHeader>
              <CardContent>
                {block.rooms.length > 0 ? (
                  <ul className="divide-y divide-border">
                    {block.rooms.map((segment) => (
                      <li key={`${segment.roomId}-${segment.from}`} className="flex flex-wrap items-center gap-3 py-2 text-sm">
                        <span className="min-w-44 font-medium">{segment.roomName}</span>
                        <span className="text-muted-foreground">
                          {segment.from} → {segment.to}
                        </span>
                        {block.status === 'open' ? (
                          <form action={pickupGroupRoom} className="flex flex-wrap items-center gap-2">
                            <input type="hidden" name="id" value={block.id} />
                            <input type="hidden" name="roomId" value={segment.roomId} />
                            <input type="hidden" name="from" value={segment.from} />
                            <input type="hidden" name="to" value={segment.to} />
                            <Input name="guestName" required placeholder="Ospite da assegnare" />
                            <Input name="guestEmail" type="email" placeholder="Email (facoltativa)" />
                            <Button type="submit" variant="outline" size="sm">
                              Ritira camera
                            </Button>
                          </form>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-muted-foreground">Nessuna notte ancora bloccata.</p>
                )}

                {block.status === 'open' && block.roomNights > 0 ? (
                  <form action={releaseGroupBlock} className="mt-3">
                    <input type="hidden" name="id" value={block.id} />
                    <Button type="submit" variant="destructive" size="sm">
                      Rilascia residuo
                    </Button>
                  </form>
                ) : null}
                {block.status === 'released' ? (
                  <p className="mt-3 text-sm text-muted-foreground">Rilasciato: {block.releaseReason ?? '—'}</p>
                ) : null}
              </CardContent>
            </Card>
          ))
        )}
      </section>
    </div>
  );
}
