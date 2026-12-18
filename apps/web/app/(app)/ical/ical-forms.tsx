'use client';

import { useActionState } from 'react';

import { createIcalExport, createIcalImport, syncIcal, removeIcal, type IcalActionState } from '@/app/actions';
import { FormAlert } from '@/components/form-alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { nativeSelectClass } from '@/lib/ui';

const initial: IcalActionState = {};

export function IcalExportForm({ rooms }: { rooms: Array<{ id: string; name: string }> }) {
  const [state, action, pending] = useActionState(createIcalExport, initial);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Esporta (leggi da fuori)</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <p className="text-sm text-muted-foreground">
          Genera un link <code className="rounded bg-muted px-1">.ics</code> per una camera da incollare nel canale (Airbnb,
          portali, calendario di un collega). Contiene solo le notti non vendibili: prenotazioni e blocchi. Trattalo come una
          password — chi ha il link vede il calendario.
        </p>
        <form action={action} className="flex flex-wrap items-end gap-3">
          <div className="flex flex-col gap-2 text-sm">
            <Label htmlFor="ical-export-room">Camera</Label>
            <select id="ical-export-room" name="roomId" required className={nativeSelectClass}>
              {rooms.map((room) => (
                <option key={room.id} value={room.id}>
                  {room.name}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-2 text-sm">
            <Label htmlFor="ical-export-label">Etichetta</Label>
            <Input id="ical-export-label" name="label" required defaultValue="Canale esterno" />
          </div>
          <Button type="submit" disabled={pending}>
            {pending ? 'Creazione…' : 'Crea link'}
          </Button>
        </form>

        {state.error ? <FormAlert>{state.error}</FormAlert> : null}
        {state.exportPath ? (
          <div className="rounded-lg border border-success/30 bg-success/10 px-3 py-2 text-sm text-success">
            <p className="font-medium">Link creato per {state.roomName} — copialo adesso, non viene mostrato di nuovo:</p>
            <code data-testid="ical-export-path" className="mt-1 block break-all font-mono text-xs">{state.exportPath}</code>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

export function IcalImportForm({ rooms }: { rooms: Array<{ id: string; name: string }> }) {
  const [state, action, pending] = useActionState(createIcalImport, initial);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Importa (leggi da fuori)</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <p className="text-sm text-muted-foreground">
          Incolla il link <code className="rounded bg-muted px-1">.ics</code> che ti ha dato il canale: le sue date occupate
          diventano blocchi sulla camera, così non vendi due volte la stessa notte.
        </p>
        <form action={action} className="flex flex-wrap items-end gap-3">
          <div className="flex flex-col gap-2 text-sm">
            <Label htmlFor="ical-import-room">Camera</Label>
            <select id="ical-import-room" name="roomId" required className={nativeSelectClass}>
              {rooms.map((room) => (
                <option key={room.id} value={room.id}>
                  {room.name}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-1 flex-col gap-2 text-sm">
            <Label htmlFor="ical-import-url">URL del calendario</Label>
            <Input
              id="ical-import-url"
              name="url"
              type="url"
              required
              placeholder="https://www.airbnb.it/calendar/ical/…ics"
              className="w-full"
            />
          </div>
          <div className="flex flex-col gap-2 text-sm">
            <Label htmlFor="ical-import-label">Etichetta</Label>
            <Input id="ical-import-label" name="label" required defaultValue="Airbnb" />
          </div>
          <Button type="submit" disabled={pending}>
            {pending ? 'Salvataggio…' : 'Aggiungi'}
          </Button>
        </form>
        {state.error ? <FormAlert>{state.error}</FormAlert> : null}
        {state.ok ? <p role="status" className="text-sm text-success">Feed aggiunto.</p> : null}
      </CardContent>
    </Card>
  );
}

export function IcalSyncButton({ feedId }: { feedId: string }) {
  const [state, action, pending] = useActionState(syncIcal, initial);
  return (
    <form action={action} className="inline">
      <input type="hidden" name="feedId" value={feedId} />
      <Button type="submit" variant="outline" size="xs" disabled={pending}>
        {pending ? 'Sincronizzo…' : 'Sincronizza'}
      </Button>
      {state.error ? <span className="ml-2 text-xs text-destructive">{state.error}</span> : null}
      {state.ok && state.message ? <span className="ml-2 text-xs text-success">{state.message}</span> : null}
    </form>
  );
}

export function IcalRemoveButton({ feedId }: { feedId: string }) {
  const [state, action, pending] = useActionState(removeIcal, initial);
  return (
    <form action={action} className="inline">
      <input type="hidden" name="feedId" value={feedId} />
      <Button type="submit" variant="destructive" size="xs" disabled={pending}>
        {pending ? 'Elimino…' : 'Elimina'}
      </Button>
      {state.error ? <span className="ml-2 text-xs text-destructive">{state.error}</span> : null}
    </form>
  );
}
