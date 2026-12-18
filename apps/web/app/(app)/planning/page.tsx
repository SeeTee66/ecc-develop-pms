import { createBlock, pushChannels, releaseBlock } from '@/app/actions';
import { FormAlert } from '@/components/form-alert';
import { PageHeader } from '@/components/page-header';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { apiFetch } from '@/lib/api';
import { nativeSelectClass } from '@/lib/ui';
import type { PlanningDto, RoomBlockDto, RoomDto } from '@resmart/contracts';

const WEEKDAY = ['dom', 'lun', 'mar', 'mer', 'gio', 'ven', 'sab'];

function isoDay(offset: number): string {
  const d = new Date();
  d.setUTCHours(12, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}

const CELL_CLASS: Record<string, string> = {
  free: 'bg-card text-muted-foreground',
  booked: 'bg-success/15 text-success',
  blocked: 'bg-warning/15 text-warning',
  out_of_service: 'bg-muted text-muted-foreground'
};

const CELL_LABEL: Record<string, string> = {
  free: '·',
  booked: 'occupata',
  blocked: 'bloccata',
  out_of_service: 'fuori servizio'
};

export default async function PlanningPage({
  searchParams
}: {
  searchParams: Promise<{ from?: string; to?: string; error?: string; pushed?: string; accepted?: string }>;
}) {
  const sp = await searchParams;
  const from = sp.from ?? isoDay(0);
  const to = sp.to ?? isoDay(7);

  const [grid, rooms, blocks] = await Promise.all([
    apiFetch<PlanningDto>(`/planning?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`),
    apiFetch<RoomDto[]>('/rooms'),
    apiFetch<RoomBlockDto[]>('/planning/blocks')
  ]);

  const planning = grid.status === 200 ? grid.data : null;
  const roomList = rooms.status === 200 ? rooms.data : [];
  const blockList = blocks.status === 200 ? blocks.data : [];
  const roomName = new Map(roomList.map((r) => [r.id, r.name]));

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Planning"
        description="Griglia camere × date. Verde = venduta, ambra = bloccata, grigio = fuori servizio. Un blocco non può coprire notti già vendute."
      />

      {sp.pushed ? (
        <p role="status" className="rounded-lg border border-success/30 bg-success/10 px-3 py-2 text-sm text-success">
          Inviati {sp.pushed} aggiornamenti al channel manager ({sp.accepted} accettati).
        </p>
      ) : null}
      {sp.error === 'channel' ? (
        <FormAlert>Push al channel manager non riuscito: verifica il periodo e riprova.</FormAlert>
      ) : null}
      {sp.error ? (
        <FormAlert>
          {sp.error === 'conflict'
            ? 'Intervallo non bloccabile: comprende notti vendute o un blocco attivo.'
            : 'Dati non validi: verifica camera, periodo e motivo.'}
        </FormAlert>
      ) : null}

      <Card>
        <CardContent>
          <form method="get" className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-2 text-sm">
              <Label htmlFor="planning-from">Dal</Label>
              <Input id="planning-from" name="from" type="date" defaultValue={from} required />
            </div>
            <div className="flex flex-col gap-2 text-sm">
              <Label htmlFor="planning-to">Al</Label>
              <Input id="planning-to" name="to" type="date" defaultValue={to} required />
            </div>
            <Button type="submit" variant="outline">
              Mostra
            </Button>
          </form>
        </CardContent>
      </Card>

      {planning ? (
        <Card>
          <CardContent>
            <Table className="border-collapse text-xs">
              <TableHeader>
                <TableRow>
                  <TableHead className="sticky left-0 bg-card">Camera</TableHead>
                  {planning.days.map((day) => {
                    const d = new Date(`${day}T12:00:00Z`);
                    return (
                      <TableHead key={day} className="min-w-16 text-center">
                        <div>{day.slice(8)}</div>
                        <div className="text-[10px] text-muted-foreground">{WEEKDAY[d.getUTCDay()]}</div>
                      </TableHead>
                    );
                  })}
                </TableRow>
              </TableHeader>
              <TableBody>
                {planning.rooms.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={planning.days.length + 1} className="h-20 text-center text-muted-foreground">
                      Nessuna camera in struttura.
                    </TableCell>
                  </TableRow>
                ) : (
                  planning.rooms.map((room) => (
                    <TableRow key={room.roomId}>
                      <TableCell className="sticky left-0 bg-card font-medium">{room.name}</TableCell>
                      {room.cells.map((cell) => (
                        <TableCell
                          key={cell.date}
                          title={cell.guestName ?? CELL_LABEL[cell.status]}
                          className={`border-l border-border/60 text-center ${CELL_CLASS[cell.status]}`}
                        >
                          {cell.status === 'booked' ? (cell.guestName ?? '').split(' ')[0] : CELL_LABEL[cell.status]}
                        </TableCell>
                      ))}
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      ) : (
        <p className="text-sm text-destructive">Griglia non disponibile per il periodo richiesto (massimo 62 giorni).</p>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Distribuisci (ARI)</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-2">
          <form action={pushChannels} className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-2 text-sm">
              <Label htmlFor="ari-from">Dal</Label>
              <Input id="ari-from" name="from" type="date" required />
            </div>
            <div className="flex flex-col gap-2 text-sm">
              <Label htmlFor="ari-to">Al</Label>
              <Input id="ari-to" name="to" type="date" required />
            </div>
            <Button type="submit">Invia disponibilità e prezzi</Button>
          </form>
          <p className="text-xs text-muted-foreground">
            Le notti vendute, bloccate o in hold vengono inviate come chiuse, senza prezzo.
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Blocca inventario</CardTitle>
        </CardHeader>
        <CardContent>
          <form action={createBlock} className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-2 text-sm">
              <Label htmlFor="block-room">Camera</Label>
              <select id="block-room" name="roomId" required className={`${nativeSelectClass} min-w-40`}>
                {roomList.map((room) => (
                  <option key={room.id} value={room.id}>
                    {room.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-2 text-sm">
              <Label htmlFor="block-from">Dal</Label>
              <Input id="block-from" name="from" type="date" required />
            </div>
            <div className="flex flex-col gap-2 text-sm">
              <Label htmlFor="block-to">Al</Label>
              <Input id="block-to" name="to" type="date" required />
            </div>
            <div className="flex flex-col gap-2 text-sm">
              <Label htmlFor="block-reason">Motivo</Label>
              <Input id="block-reason" name="reason" required placeholder="manutenzione" />
            </div>
            <Button type="submit">Blocca</Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Camera</TableHead>
                <TableHead>Periodo</TableHead>
                <TableHead>Motivo</TableHead>
                <TableHead>Sblocca</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {blockList.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={4} className="h-20 text-center text-muted-foreground">
                    Nessun blocco attivo.
                  </TableCell>
                </TableRow>
              ) : (
                blockList.map((block) => (
                  <TableRow key={block.id}>
                    <TableCell className="font-medium">{roomName.get(block.roomId) ?? block.roomId}</TableCell>
                    <TableCell>
                      {block.from} → {block.to}
                    </TableCell>
                    <TableCell>{block.reason}</TableCell>
                    <TableCell>
                      <form action={releaseBlock} className="flex items-center gap-2">
                        <input type="hidden" name="id" value={block.id} />
                        <Input name="reason" required placeholder="motivo" className="w-32" />
                        <Button type="submit" variant="outline" size="sm">
                          Sblocca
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
