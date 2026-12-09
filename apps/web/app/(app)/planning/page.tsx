import { createBlock, pushChannels, releaseBlock } from '@/app/actions';
import { apiFetch } from '@/lib/api';
import type { PlanningDto, RoomBlockDto, RoomDto } from '@resmart/contracts';

const WEEKDAY = ['dom', 'lun', 'mar', 'mer', 'gio', 'ven', 'sab'];

function isoDay(offset: number): string {
  const d = new Date();
  d.setUTCHours(12, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}

const CELL_CLASS: Record<string, string> = {
  free: 'bg-white text-stone-400',
  booked: 'bg-emerald-100 text-emerald-900',
  blocked: 'bg-amber-100 text-amber-900',
  out_of_service: 'bg-stone-200 text-stone-500'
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
      <section className="flex flex-col gap-3">
        <h2 className="text-xl font-semibold">Planning</h2>
        <p className="text-sm text-stone-600">
          Griglia camere × date. Verde = venduta, ambra = bloccata, grigio = fuori servizio. Un blocco non può coprire
          notti già vendute.
        </p>
        {sp.pushed ? (
          <p role="status" className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
            Inviati {sp.pushed} aggiornamenti al channel manager ({sp.accepted} accettati).
          </p>
        ) : null}
        {sp.error === 'channel' ? (
          <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
            Push al channel manager non riuscito: verifica il periodo e riprova.
          </p>
        ) : null}
        {sp.error ? (
          <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
            {sp.error === 'conflict'
              ? 'Intervallo non bloccabile: comprende notti vendute o un blocco attivo.'
              : 'Dati non validi: verifica camera, periodo e motivo.'}
          </p>
        ) : null}

        <form method="get" className="flex flex-wrap items-end gap-3 rounded-xl border border-stone-200 bg-white p-4">
          <label className="flex flex-col gap-1 text-sm">
            Dal
            <input name="from" type="date" defaultValue={from} required className="rounded-lg border border-stone-300 px-3 py-2" />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Al
            <input name="to" type="date" defaultValue={to} required className="rounded-lg border border-stone-300 px-3 py-2" />
          </label>
          <button type="submit" className="rounded-lg border border-stone-300 px-4 py-2 hover:bg-stone-100">
            Mostra
          </button>
        </form>
      </section>

      {planning ? (
        <section className="overflow-x-auto rounded-xl border border-stone-200 bg-white">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-stone-200 text-stone-500">
                <th className="sticky left-0 bg-white px-3 py-2 font-medium">Camera</th>
                {planning.days.map((day) => {
                  const d = new Date(`${day}T12:00:00Z`);
                  return (
                    <th key={day} className="min-w-16 px-2 py-2 text-center font-medium">
                      <div>{day.slice(8)}</div>
                      <div className="text-[10px] text-stone-400">{WEEKDAY[d.getUTCDay()]}</div>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {planning.rooms.length === 0 ? (
                <tr>
                  <td colSpan={planning.days.length + 1} className="px-4 py-6 text-center text-stone-500">
                    Nessuna camera in struttura.
                  </td>
                </tr>
              ) : (
                planning.rooms.map((room) => (
                  <tr key={room.roomId} className="border-b border-stone-100 last:border-0">
                    <th className="sticky left-0 bg-white px-3 py-2 text-left font-medium">{room.name}</th>
                    {room.cells.map((cell) => (
                      <td
                        key={cell.date}
                        title={cell.guestName ?? CELL_LABEL[cell.status]}
                        className={`border-l border-stone-100 px-1 py-2 text-center ${CELL_CLASS[cell.status]}`}
                      >
                        {cell.status === 'booked' ? (cell.guestName ?? '').split(' ')[0] : CELL_LABEL[cell.status]}
                      </td>
                    ))}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </section>
      ) : (
        <p className="text-sm text-red-700">Griglia non disponibile per il periodo richiesto (massimo 62 giorni).</p>
      )}

      <section className="rounded-xl border border-stone-200 bg-white p-4">
        <h3 className="mb-3 text-sm font-semibold uppercase tracking-wide text-stone-500">Distribuisci (ARI)</h3>
        <form action={pushChannels} className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1 text-sm">
            Dal
            <input name="from" type="date" required className="rounded-lg border border-stone-300 px-3 py-2" />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Al
            <input name="to" type="date" required className="rounded-lg border border-stone-300 px-3 py-2" />
          </label>
          <button type="submit" className="rounded-lg bg-stone-900 px-4 py-2 text-white hover:bg-stone-700">
            Invia disponibilità e prezzi
          </button>
        </form>
        <p className="mt-2 text-xs text-stone-500">
          Le notti vendute, bloccate o in hold vengono inviate come chiuse, senza prezzo.
        </p>
      </section>

      <section className="rounded-xl border border-stone-200 bg-white p-4">
        <h3 className="mb-3 text-sm font-semibold uppercase tracking-wide text-stone-500">Blocca inventario</h3>
        <form action={createBlock} className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1 text-sm">
            Camera
            <select name="roomId" required className="min-w-40 rounded-lg border border-stone-300 px-3 py-2">
              {roomList.map((room) => (
                <option key={room.id} value={room.id}>
                  {room.name}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Dal
            <input name="from" type="date" required className="rounded-lg border border-stone-300 px-3 py-2" />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Al
            <input name="to" type="date" required className="rounded-lg border border-stone-300 px-3 py-2" />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Motivo
            <input name="reason" required placeholder="manutenzione" className="rounded-lg border border-stone-300 px-3 py-2" />
          </label>
          <button type="submit" className="rounded-lg bg-stone-900 px-4 py-2 text-white hover:bg-stone-700">
            Blocca
          </button>
        </form>
      </section>

      <section className="overflow-x-auto rounded-xl border border-stone-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-stone-200 text-stone-500">
            <tr>
              <th className="px-4 py-3 font-medium">Camera</th>
              <th className="px-4 py-3 font-medium">Periodo</th>
              <th className="px-4 py-3 font-medium">Motivo</th>
              <th className="px-4 py-3 font-medium">Sblocca</th>
            </tr>
          </thead>
          <tbody>
            {blockList.length === 0 ? (
              <tr>
                <td colSpan={4} className="px-4 py-6 text-center text-stone-500">
                  Nessun blocco attivo.
                </td>
              </tr>
            ) : (
              blockList.map((block) => (
                <tr key={block.id} className="border-b border-stone-100 last:border-0">
                  <td className="px-4 py-3 font-medium">{roomName.get(block.roomId) ?? block.roomId}</td>
                  <td className="px-4 py-3">
                    {block.from} → {block.to}
                  </td>
                  <td className="px-4 py-3">{block.reason}</td>
                  <td className="px-4 py-3">
                    <form action={releaseBlock} className="flex items-center gap-2">
                      <input type="hidden" name="id" value={block.id} />
                      <input name="reason" required placeholder="motivo" className="w-32 rounded-lg border border-stone-300 px-2 py-1" />
                      <button type="submit" className="rounded-lg border border-stone-300 px-2 py-1 hover:bg-stone-100">
                        Sblocca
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
