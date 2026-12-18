import type { RoomDto } from '@resmart/contracts';

import { createRoom, updateCleaning } from '@/app/actions';
import { PageHeader } from '@/components/page-header';
import { FormAlert } from '@/components/form-alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { apiFetch } from '@/lib/api';
import { nativeSelectClass } from '@/lib/ui';

const CLEANING_LABEL: Record<RoomDto['cleaningState'], string> = {
  dirty: 'Da pulire',
  in_cleaning: 'In pulizia',
  clean: 'Pulita',
  inspected: 'Ispezionata'
};

/** Allowed cleaning moves, same state machine as packages/domain. */
const CLEANING_NEXT: Record<RoomDto['cleaningState'], RoomDto['cleaningState'][]> = {
  dirty: ['in_cleaning'],
  in_cleaning: ['clean', 'dirty'],
  clean: ['inspected', 'in_cleaning'],
  inspected: ['in_cleaning']
};

const CLEANING_BADGE: Record<RoomDto['cleaningState'], 'default' | 'secondary' | 'outline'> = {
  dirty: 'outline',
  in_cleaning: 'secondary',
  clean: 'default',
  inspected: 'default'
};

export default async function RoomsPage({
  searchParams
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error } = await searchParams;
  const rooms = await apiFetch<RoomDto[]>('/rooms');
  const list = rooms.status === 200 ? rooms.data : [];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Camere" description="Inventario camere, tariffa base e stato di pulizia." />

      {error ? <FormAlert>Dati non validi: verifica nome, tariffa e stato della camera.</FormAlert> : null}

      <Card>
        <CardHeader>
          <CardTitle>Nuova camera</CardTitle>
        </CardHeader>
        <CardContent>
          <form action={createRoom} className="flex flex-wrap items-end gap-3">
            <div className="flex min-w-48 flex-1 flex-col gap-2">
              <Label htmlFor="room-name">Nome</Label>
              <Input id="room-name" name="name" required placeholder="Camera 101" />
            </div>
            <div className="flex w-48 flex-col gap-2">
              <Label htmlFor="room-amount">Tariffa base (EUR/notte)</Label>
              <Input id="room-amount" name="amount" type="number" min="1" step="0.01" required placeholder="95.00" />
            </div>
            <Button type="submit">Aggiungi camera</Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Elenco</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Camera</TableHead>
                <TableHead>Tariffa</TableHead>
                <TableHead>Pulizia</TableHead>
                <TableHead>Stato tecnico</TableHead>
                <TableHead>Aggiorna pulizia</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} className="h-20 text-center text-muted-foreground">
                    Nessuna camera: crea la prima per iniziare.
                  </TableCell>
                </TableRow>
              ) : (
                list.map((room) => (
                  <TableRow key={room.id}>
                    <TableCell className="font-medium">{room.name}</TableCell>
                    <TableCell>
                      {(room.baseRate.amount / 100).toFixed(2)} {room.baseRate.currency}
                    </TableCell>
                    <TableCell>
                      <Badge variant={CLEANING_BADGE[room.cleaningState]}>{CLEANING_LABEL[room.cleaningState]}</Badge>
                    </TableCell>
                    <TableCell>{room.technicalState}</TableCell>
                    <TableCell>
                      <form action={updateCleaning} className="flex flex-wrap items-center gap-2">
                        <input type="hidden" name="id" value={room.id} />
                        <select
                          name="to"
                          aria-label="Nuovo stato di pulizia"
                          defaultValue={CLEANING_NEXT[room.cleaningState][0]}
                          className={`${nativeSelectClass} w-36`}
                        >
                          {CLEANING_NEXT[room.cleaningState].map((next) => (
                            <option key={next} value={next}>
                              {CLEANING_LABEL[next]}
                            </option>
                          ))}
                        </select>
                        <Input name="reason" required placeholder="motivo" className="w-32" />
                        <Button type="submit" variant="outline" size="sm">
                          Salva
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
