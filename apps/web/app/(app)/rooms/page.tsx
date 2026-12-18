import { createRoom, updateCleaning } from '@/app/actions';
import { apiFetch } from '@/lib/api';
import type { RoomDto } from '@resmart/contracts';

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
      <section className="flex flex-col gap-3">
        <h2 className="text-xl font-semibold">Camere</h2>
        {error ? (
          <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
            Dati non validi: verifica nome, tariffa e stato della camera.
          </p>
        ) : null}

        <form action={createRoom} className="flex flex-wrap items-end gap-3 rounded-xl border border-border bg-card p-4">
          <label className="flex flex-col gap-1 text-sm">
            Nome
            <input name="name" required placeholder="Camera 101" className="rounded-lg border border-input px-3 py-2" />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Tariffa base (EUR/notte)
            <input name="amount" type="number" min="1" step="0.01" required placeholder="95.00" className="w-40 rounded-lg border border-input px-3 py-2" />
          </label>
          <button type="submit" className="rounded-lg bg-primary px-4 py-2 text-primary-foreground hover:bg-primary/85">
            Aggiungi camera
          </button>
        </form>
      </section>

      <section className="overflow-x-auto rounded-xl border border-border bg-card">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-border text-muted-foreground">
            <tr>
              <th className="px-4 py-3 font-medium">Camera</th>
              <th className="px-4 py-3 font-medium">Tariffa</th>
              <th className="px-4 py-3 font-medium">Pulizia</th>
              <th className="px-4 py-3 font-medium">Stato tecnico</th>
              <th className="px-4 py-3 font-medium">Aggiorna pulizia</th>
            </tr>
          </thead>
          <tbody>
            {list.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-6 text-center text-muted-foreground">
                  Nessuna camera: crea la prima per iniziare.
                </td>
              </tr>
            ) : (
              list.map((room) => (
                <tr key={room.id} className="border-b border-border/60 last:border-0">
                  <td className="px-4 py-3 font-medium">{room.name}</td>
                  <td className="px-4 py-3">
                    {(room.baseRate.amount / 100).toFixed(2)} {room.baseRate.currency}
                  </td>
                  <td className="px-4 py-3">{CLEANING_LABEL[room.cleaningState]}</td>
                  <td className="px-4 py-3">{room.technicalState}</td>
                  <td className="px-4 py-3">
                    <form action={updateCleaning} className="flex flex-wrap items-center gap-2">
                      <input type="hidden" name="id" value={room.id} />
                      <select name="to" defaultValue={CLEANING_NEXT[room.cleaningState][0]} className="rounded-lg border border-input px-2 py-1">
                        {CLEANING_NEXT[room.cleaningState].map((next) => (
                          <option key={next} value={next}>
                            {CLEANING_LABEL[next]}
                          </option>
                        ))}
                      </select>
                      <input name="reason" required placeholder="motivo" className="w-32 rounded-lg border border-input px-2 py-1" />
                      <button type="submit" className="rounded-lg border border-input px-2 py-1 hover:bg-muted">
                        Salva
                      </button>
                    </form>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </section>
    </div>
  );
}
