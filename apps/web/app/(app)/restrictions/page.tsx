import type { DateRestrictionDto, MeDto, RoomDto } from '@resmart/contracts';

import { apiFetch } from '@/lib/api';
import { removeRestriction, upsertRestriction } from '@/app/actions';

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
      <section className="flex flex-col gap-3">
        <h2 className="text-xl font-semibold">Restrizioni di soggiorno</h2>
        <p className="text-sm text-stone-600">
          Stop-sell, minimo/massimo notti, chiusura in arrivo/partenza e anticipo minimo/massimo per data, camera e
          canale. La regola più specifica prevale (camera+canale &gt; camera &gt; struttura+canale &gt; struttura) e ogni
          offerta esclusa riporta il motivo. FR-06-03/06-05.
        </p>
        {sp.error ? (
          <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
            {sp.error === 'invalid'
              ? 'Dati non validi: indica la data e almeno una regola, con valori coerenti.'
              : 'Operazione non riuscita: riprova.'}
          </p>
        ) : null}

        <form method="get" className="flex flex-wrap items-end gap-3 rounded-xl border border-stone-200 bg-white p-4 text-sm">
          <label className="flex flex-col gap-1">
            Dal
            <input name="from" type="date" defaultValue={from} required className="rounded-lg border border-stone-300 px-3 py-2" />
          </label>
          <label className="flex flex-col gap-1">
            Al
            <input name="to" type="date" defaultValue={to} required className="rounded-lg border border-stone-300 px-3 py-2" />
          </label>
          <button type="submit" className="rounded-lg border border-stone-300 px-4 py-2 hover:bg-stone-50">
            Mostra
          </button>
        </form>

        <form action={upsertRestriction} className="flex flex-wrap items-end gap-3 rounded-xl border border-stone-200 bg-white p-4 text-sm" data-testid="restriction-form">
          <label className="flex flex-col gap-1">
            Data
            <input name="stayDate" type="date" defaultValue={from} required className="rounded-lg border border-stone-300 px-3 py-2" />
          </label>
          <label className="flex flex-col gap-1">
            Camera
            <select name="roomId" defaultValue="" className="min-w-40 rounded-lg border border-stone-300 px-3 py-2">
              <option value="">Tutta la struttura</option>
              {roomList.map((room) => (
                <option key={room.id} value={room.id}>
                  {room.name}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            Canale
            <select name="channel" defaultValue="all" className="rounded-lg border border-stone-300 px-3 py-2">
              <option value="all">Tutti i canali</option>
              <option value="direct">Front desk / diretto</option>
              <option value="booking_engine">Booking engine</option>
            </select>
          </label>
          <label className="flex flex-col gap-1">
            Min notti
            <input name="minStay" type="number" min={1} placeholder="es. 3" className="w-24 rounded-lg border border-stone-300 px-3 py-2" />
          </label>
          <label className="flex flex-col gap-1">
            Max notti
            <input name="maxStay" type="number" min={1} placeholder="es. 14" className="w-24 rounded-lg border border-stone-300 px-3 py-2" />
          </label>
          <label className="flex flex-col gap-1">
            Anticipo min (gg)
            <input name="minAdvanceDays" type="number" min={0} placeholder="es. 2" className="w-24 rounded-lg border border-stone-300 px-3 py-2" />
          </label>
          <label className="flex flex-col gap-1">
            Anticipo max (gg)
            <input name="maxAdvanceDays" type="number" min={0} placeholder="es. 365" className="w-24 rounded-lg border border-stone-300 px-3 py-2" />
          </label>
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
          <button type="submit" className="rounded-lg bg-stone-900 px-4 py-2 text-white hover:bg-stone-700">
            Salva restrizione
          </button>
        </form>
      </section>

      <section className="overflow-x-auto rounded-xl border border-stone-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-stone-200 text-stone-500">
            <tr>
              <th className="px-4 py-3 font-medium">Data</th>
              <th className="px-4 py-3 font-medium">Ambito</th>
              <th className="px-4 py-3 font-medium">Canale</th>
              <th className="px-4 py-3 font-medium">Regole</th>
              <th className="px-4 py-3 font-medium">Azioni</th>
            </tr>
          </thead>
          <tbody>
            {list.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-6 text-center text-stone-500">
                  Nessuna restrizione nell’intervallo.
                </td>
              </tr>
            ) : (
              list.map((rule) => (
                <tr key={rule.id} data-testid="restriction-row" className="border-b border-stone-100 last:border-0">
                  <td className="px-4 py-3">{rule.stayDate}</td>
                  <td className="px-4 py-3">
                    {rule.roomId ? roomList.find((r) => r.id === rule.roomId)?.name ?? 'Camera' : 'Tutta la struttura'}
                  </td>
                  <td className="px-4 py-3">{CHANNEL_LABEL[rule.channel]}</td>
                  <td className="px-4 py-3">{describe(rule)}</td>
                  <td className="px-4 py-3">
                    <form action={removeRestriction} className="flex items-center gap-2">
                      <input type="hidden" name="id" value={rule.id} />
                      <input
                        name="reason"
                        required
                        placeholder="motivo"
                        className="w-32 rounded-lg border border-stone-300 px-2 py-1 text-xs"
                      />
                      <button type="submit" className="rounded-lg border border-stone-300 px-3 py-1 text-xs hover:bg-stone-50">
                        Rimuovi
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
