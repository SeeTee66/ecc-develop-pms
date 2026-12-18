import type { DateRestrictionDto, MeDto, RoomDto } from '@resmart/contracts';

import { apiFetch } from '@/lib/api';
import { removeRestriction, upsertRestriction } from '@/app/actions';
import { FormAlert } from '@/components/form-alert';
import { PageHeader } from '@/components/page-header';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { nativeSelectClass } from '@/lib/ui';

const CHANNEL_LABEL: Record<DateRestrictionDto['channel'], string> = {
  all: 'Tutti i canali',
  direct: 'Front desk / diretto',
  booking_engine: 'Booking engine'
};

function describe(rule: DateRestrictionDto): string {
  const parts: string[] = [];
  if (rule.stopSell) parts.push('stop-sell');
  if (rule.minStay !== null) parts.push(`minimo ${rule.minStay} notti`);
  if (rule.maxStay !== null) parts.push(`massimo ${rule.maxStay} notti`);
  if (rule.closedToArrival) parts.push('chiuso in arrivo');
  if (rule.closedToDeparture) parts.push('chiuso in partenza');
  if (rule.minAdvanceDays !== null) parts.push(`anticipo minimo ${rule.minAdvanceDays} gg`);
  if (rule.maxAdvanceDays !== null) parts.push(`anticipo massimo ${rule.maxAdvanceDays} gg`);
  return parts.join(' · ');
}

export default async function RestrictionsPage({
  searchParams
}: {
  searchParams: Promise<{ from?: string; to?: string; error?: string }>;
}) {
  const sp = await searchParams;
  const me = await apiFetch<MeDto>('/me');
  const businessDate = me.status === 200 ? me.data.tenant.businessDate : '';

  const from = sp.from ?? businessDate;
  const to =
    sp.to ??
    (businessDate
      ? new Date(Date.parse(`${businessDate}T00:00:00.000Z`) + 30 * 86_400_000).toISOString().slice(0, 10)
      : '');

  const [rules, rooms] = await Promise.all([
    from && to
      ? apiFetch<DateRestrictionDto[]>(`/restrictions?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`)
      : Promise.resolve({ status: 200, data: [] as DateRestrictionDto[] }),
    apiFetch<RoomDto[]>('/rooms')
  ]);

  const list = rules.status === 200 ? rules.data : [];
  const roomList = rooms.status === 200 ? rooms.data : [];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Restrizioni di soggiorno"
        description="Stop-sell, minimo/massimo notti, chiusura in arrivo/partenza e anticipo minimo/massimo per data, camera e canale. La regola più specifica prevale (camera+canale > camera > struttura+canale > struttura) e ogni offerta esclusa riporta il motivo. FR-06-03/06-05."
      />

      {sp.error ? (
        <FormAlert>
          {sp.error === 'invalid'
            ? 'Dati non validi: indica la data e almeno una regola, con valori coerenti.'
            : 'Operazione non riuscita: riprova.'}
        </FormAlert>
      ) : null}

      <Card>
        <CardContent>
          <form method="get" className="flex flex-wrap items-end gap-3 text-sm">
            <div className="flex flex-col gap-2">
              <Label htmlFor="restrictions-from">Dal</Label>
              <Input id="restrictions-from" name="from" type="date" defaultValue={from} required />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="restrictions-to">Al</Label>
              <Input id="restrictions-to" name="to" type="date" defaultValue={to} required />
            </div>
            <Button type="submit" variant="outline">
              Mostra
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardContent>
          <form action={upsertRestriction} className="flex flex-wrap items-end gap-3 text-sm" data-testid="restriction-form">
            <div className="flex flex-col gap-2">
              <Label htmlFor="restriction-date">Data</Label>
              <Input id="restriction-date" name="stayDate" type="date" defaultValue={from} required />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="restriction-room">Camera</Label>
              <select id="restriction-room" name="roomId" defaultValue="" className={`${nativeSelectClass} min-w-40`}>
                <option value="">Tutta la struttura</option>
                {roomList.map((room) => (
                  <option key={room.id} value={room.id}>
                    {room.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="restriction-channel">Canale</Label>
              <select id="restriction-channel" name="channel" defaultValue="all" className={`${nativeSelectClass} w-44`}>
                <option value="all">Tutti i canali</option>
                <option value="direct">Front desk / diretto</option>
                <option value="booking_engine">Booking engine</option>
              </select>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="restriction-min-stay">Min notti</Label>
              <Input id="restriction-min-stay" name="minStay" type="number" min={1} placeholder="es. 3" className="w-24" />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="restriction-max-stay">Max notti</Label>
              <Input id="restriction-max-stay" name="maxStay" type="number" min={1} placeholder="es. 14" className="w-24" />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="restriction-min-advance">Anticipo min (gg)</Label>
              <Input id="restriction-min-advance" name="minAdvanceDays" type="number" min={0} placeholder="es. 2" className="w-24" />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="restriction-max-advance">Anticipo max (gg)</Label>
              <Input id="restriction-max-advance" name="maxAdvanceDays" type="number" min={0} placeholder="es. 365" className="w-24" />
            </div>
            <label className="flex items-center gap-2 pb-2">
              <input name="stopSell" type="checkbox" className="h-4 w-4" />
              Stop-sell
            </label>
            <label className="flex items-center gap-2 pb-2">
              <input name="closedToArrival" type="checkbox" className="h-4 w-4" />
              Chiuso in arrivo
            </label>
            <label className="flex items-center gap-2 pb-2">
              <input name="closedToDeparture" type="checkbox" className="h-4 w-4" />
              Chiuso in partenza
            </label>
            <Button type="submit">Salva restrizione</Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Data</TableHead>
                <TableHead>Ambito</TableHead>
                <TableHead>Canale</TableHead>
                <TableHead>Regole</TableHead>
                <TableHead>Azioni</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} className="h-20 text-center text-muted-foreground">
                    Nessuna restrizione nell’intervallo.
                  </TableCell>
                </TableRow>
              ) : (
                list.map((rule) => (
                  <TableRow key={rule.id} data-testid="restriction-row">
                    <TableCell>{rule.stayDate}</TableCell>
                    <TableCell>
                      {rule.roomId ? roomList.find((r) => r.id === rule.roomId)?.name ?? 'Camera' : 'Tutta la struttura'}
                    </TableCell>
                    <TableCell>{CHANNEL_LABEL[rule.channel]}</TableCell>
                    <TableCell>{describe(rule)}</TableCell>
                    <TableCell>
                      <form action={removeRestriction} className="flex items-center gap-2">
                        <input type="hidden" name="id" value={rule.id} />
                        <Input name="reason" required placeholder="motivo" className="w-32" />
                        <Button type="submit" variant="outline" size="sm">
                          Rimuovi
                        </Button>
                      </form>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
