'use client';

import { useActionState } from 'react';

import { createIcalExport, createIcalImport, syncIcal, removeIcal, type IcalActionState } from '@/app/actions';

const initial: IcalActionState = {};

export function IcalExportForm({ rooms }: { rooms: Array<{ id: string; name: string }> }) {
  const [state, action, pending] = useActionState(createIcalExport, initial);

  return (
    <div className="space-y-3 rounded-xl border border-stone-200 bg-white p-4">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-stone-500">Esporta (leggi da fuori)</h2>
      <p className="text-sm text-stone-600">
        Genera un link <code className="rounded bg-stone-100 px-1">.ics</code> per una camera da incollare nel canale (Airbnb,
        portali, calendario di un collega). Contiene solo le notti non vendibili: prenotazioni e blocchi. Trattalo come una
        password — chi ha il link vede il calendario.
      </p>
      <form action={action} className="flex flex-wrap items-end gap-3">
        <label className="text-sm">
          <span className="mb-1 block text-stone-600">Camera</span>
          <select name="roomId" required className="rounded-lg border border-stone-300 px-3 py-2">
            {rooms.map((room) => (
              <option key={room.id} value={room.id}>
                {room.name}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm">
          <span className="mb-1 block text-stone-600">Etichetta</span>
          <input name="label" required defaultValue="Canale esterno" className="rounded-lg border border-stone-300 px-3 py-2" />
        </label>
        <button type="submit" disabled={pending} className="rounded-lg bg-stone-900 px-4 py-2 text-white hover:bg-stone-700 disabled:opacity-50">
          {pending ? 'Creazione…' : 'Crea link'}
        </button>
      </form>

      {state.error ? <p role="alert" className="text-sm text-red-700">{state.error}</p> : null}
      {state.exportPath ? (
        <div className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
          <p className="font-medium">Link creato per {state.roomName} — copialo adesso, non viene mostrato di nuovo:</p>
          <code data-testid="ical-export-path" className="mt-1 block break-all font-mono text-xs">{state.exportPath}</code>
        </div>
      ) : null}
    </div>
  );
}

export function IcalImportForm({ rooms }: { rooms: Array<{ id: string; name: string }> }) {
  const [state, action, pending] = useActionState(createIcalImport, initial);

  return (
    <div className="space-y-3 rounded-xl border border-stone-200 bg-white p-4">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-stone-500">Importa (leggi da fuori)</h2>
      <p className="text-sm text-stone-600">
        Incolla il link <code className="rounded bg-stone-100 px-1">.ics</code> che ti ha dato il canale: le sue date occupate
        diventano blocchi sulla camera, così non vendi due volte la stessa notte.
      </p>
      <form action={action} className="flex flex-wrap items-end gap-3">
        <label className="text-sm">
          <span className="mb-1 block text-stone-600">Camera</span>
          <select name="roomId" required className="rounded-lg border border-stone-300 px-3 py-2">
            {rooms.map((room) => (
              <option key={room.id} value={room.id}>
                {room.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex-1 text-sm">
          <span className="mb-1 block text-stone-600">URL del calendario</span>
          <input name="url" type="url" required placeholder="https://www.airbnb.it/calendar/ical/…ics" className="w-full rounded-lg border border-stone-300 px-3 py-2" />
        </label>
        <label className="text-sm">
          <span className="mb-1 block text-stone-600">Etichetta</span>
          <input name="label" required defaultValue="Airbnb" className="rounded-lg border border-stone-300 px-3 py-2" />
        </label>
        <button type="submit" disabled={pending} className="rounded-lg bg-stone-900 px-4 py-2 text-white hover:bg-stone-700 disabled:opacity-50">
          {pending ? 'Salvataggio…' : 'Aggiungi'}
        </button>
      </form>
      {state.error ? <p role="alert" className="text-sm text-red-700">{state.error}</p> : null}
      {state.ok ? <p role="status" className="text-sm text-emerald-700">Feed aggiunto.</p> : null}
    </div>
  );
}

export function IcalSyncButton({ feedId }: { feedId: string }) {
  const [state, action, pending] = useActionState(syncIcal, initial);
  return (
    <form action={action} className="inline">
      <input type="hidden" name="feedId" value={feedId} />
      <button type="submit" disabled={pending} className="rounded border border-stone-300 px-2 py-1 text-xs hover:bg-stone-50">
        {pending ? 'Sincronizzo…' : 'Sincronizza'}
      </button>
      {state.error ? <span className="ml-2 text-xs text-red-700">{state.error}</span> : null}
      {state.ok && state.message ? <span className="ml-2 text-xs text-emerald-700">{state.message}</span> : null}
    </form>
  );
}

export function IcalRemoveButton({ feedId }: { feedId: string }) {
  const [state, action, pending] = useActionState(removeIcal, initial);
  return (
    <form action={action} className="inline">
      <input type="hidden" name="feedId" value={feedId} />
      <button type="submit" disabled={pending} className="rounded border border-red-200 px-2 py-1 text-xs text-red-700 hover:bg-red-50">
        {pending ? 'Elimino…' : 'Elimina'}
      </button>
      {state.error ? <span className="ml-2 text-xs text-red-700">{state.error}</span> : null}
    </form>
  );
}
