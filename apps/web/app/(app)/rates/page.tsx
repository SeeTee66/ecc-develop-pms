import { createRatePlan, deactivateRate } from '@/app/actions';
import { apiFetch } from '@/lib/api';
import type { RatePlanDto, RateQuoteDto, RoomDto } from '@resmart/contracts';

export default async function RatesPage({
  searchParams
}: {
  searchParams: Promise<{ roomId?: string; from?: string; to?: string; error?: string }>;
}) {
  const sp = await searchParams;
  const [plans, rooms] = await Promise.all([apiFetch<RatePlanDto[]>('/rates'), apiFetch<RoomDto[]>('/rooms')]);

  const planList = plans.status === 200 ? plans.data : [];
  const roomList = rooms.status === 200 ? rooms.data : [];
  const roomName = new Map(roomList.map((r) => [r.id, r.name]));

  let quote: RateQuoteDto | null = null;
  if (sp.roomId && sp.from && sp.to) {
    const res = await apiFetch<RateQuoteDto>(
      `/rates/quote?roomId=${encodeURIComponent(sp.roomId)}&checkIn=${encodeURIComponent(sp.from)}&checkOut=${encodeURIComponent(sp.to)}`
    );
    quote = res.status === 200 ? res.data : null;
  }

  const euro = (minor: number): string => (minor / 100).toFixed(2);

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-2">
        <h2 className="text-xl font-semibold">Tariffe</h2>
        <p className="text-sm text-stone-600">
          Piani tariffari per periodo e camera (o per tutta la struttura). In caso di sovrapposizione vince la camera
          specifica, poi la priorità più alta; un conflitto irrisolto blocca il preventivo.
        </p>
      </section>

      {sp.error ? (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          Operazione non riuscita: verifica date, importo e priorità.
        </p>
      ) : null}

      <section className="rounded-xl border border-stone-200 bg-white p-4">
        <h3 className="mb-3 text-sm font-semibold uppercase tracking-wide text-stone-500">Nuovo piano</h3>
        <form action={createRatePlan} className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1 text-sm">
            Nome
            <input name="name" required placeholder="Alta stagione" className="rounded-lg border border-stone-300 px-3 py-2" />
          </label>
          <label className="flex flex-col gap-1 text-sm">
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
          <label className="flex flex-col gap-1 text-sm">
            Prezzo/notte (EUR)
            <input name="amount" type="number" min="1" step="0.01" required placeholder="120.00" className="w-32 rounded-lg border border-stone-300 px-3 py-2" />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Dal
            <input name="validFrom" type="date" required className="rounded-lg border border-stone-300 px-3 py-2" />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Al
            <input name="validTo" type="date" required className="rounded-lg border border-stone-300 px-3 py-2" />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Priorità
            <input name="priority" type="number" min="0" defaultValue="0" className="w-20 rounded-lg border border-stone-300 px-3 py-2" />
          </label>
          <button type="submit" className="rounded-lg bg-stone-900 px-4 py-2 text-white hover:bg-stone-700">
            Aggiungi piano
          </button>
        </form>
      </section>

      <section className="rounded-xl border border-stone-200 bg-white p-4">
        <h3 className="mb-3 text-sm font-semibold uppercase tracking-wide text-stone-500">Preventivo notte per notte</h3>
        <form method="get" className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1 text-sm">
            Camera
            <select name="roomId" defaultValue={sp.roomId ?? roomList[0]?.id ?? ''} required className="min-w-40 rounded-lg border border-stone-300 px-3 py-2">
              {roomList.map((room) => (
                <option key={room.id} value={room.id}>
                  {room.name}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Dal
            <input name="from" type="date" defaultValue={sp.from} required className="rounded-lg border border-stone-300 px-3 py-2" />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Al
            <input name="to" type="date" defaultValue={sp.to} required className="rounded-lg border border-stone-300 px-3 py-2" />
          </label>
          <button type="submit" className="rounded-lg border border-stone-300 px-4 py-2 hover:bg-stone-100">
            Calcola
          </button>
        </form>

        {quote ? (
          <div className="mt-4 flex flex-col gap-3">
            <table className="w-full text-left text-sm">
              <thead className="text-stone-500">
                <tr>
                  <th className="py-1 font-medium">Notte</th>
                  <th className="py-1 font-medium">Prezzo</th>
                  <th className="py-1 font-medium">Piano</th>
                </tr>
              </thead>
              <tbody>
                {quote.nights.map((night) => (
                  <tr key={night.date} className="border-t border-stone-100">
                    <td className="py-1.5">{night.date}</td>
                    <td className="py-1.5">{euro(night.amount.amount)} EUR</td>
                    <td className="py-1.5 text-stone-500">
                      {night.planId ? planList.find((p) => p.id === night.planId)?.name ?? night.planId : 'tariffa base camera'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="text-sm font-medium">
              Totale {quote.nights.length} notti: {euro(quote.total.amount)} EUR
            </p>
            {quote.restrictions.sellable ? (
              <p className="text-sm text-emerald-700">Nessuna restrizione attiva per questo soggiorno.</p>
            ) : (
              <p role="alert" className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
                Offerta non vendibile: {quote.restrictions.violations.map((v) => v.message).join('; ')}
              </p>
            )}
          </div>
        ) : sp.roomId ? (
          <p className="mt-4 text-sm text-red-700">Preventivo non disponibile: conflitto di piani o date non valide.</p>
        ) : null}
      </section>

      <section className="overflow-x-auto rounded-xl border border-stone-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-stone-200 text-stone-500">
            <tr>
              <th className="px-4 py-3 font-medium">Piano</th>
              <th className="px-4 py-3 font-medium">Ambito</th>
              <th className="px-4 py-3 font-medium">Periodo</th>
              <th className="px-4 py-3 font-medium">Prezzo</th>
              <th className="px-4 py-3 font-medium">Priorità</th>
              <th className="px-4 py-3 font-medium">Ritira</th>
            </tr>
          </thead>
          <tbody>
            {planList.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-6 text-center text-stone-500">
                  Nessun piano attivo.
                </td>
              </tr>
            ) : (
              planList.map((plan) => (
                <tr key={plan.id} className="border-b border-stone-100 last:border-0">
                  <td className="px-4 py-3 font-medium">{plan.name}</td>
                  <td className="px-4 py-3">{plan.roomId ? roomName.get(plan.roomId) ?? plan.roomId : 'Struttura'}</td>
                  <td className="px-4 py-3">
                    {plan.validFrom} → {plan.validTo}
                  </td>
                  <td className="px-4 py-3">
                    {euro(plan.amount.amount)} EUR
                    {plan.daysOfWeek ? ` (${plan.daysOfWeek.join(', ')})` : ''}
                  </td>
                  <td className="px-4 py-3">{plan.priority}</td>
                  <td className="px-4 py-3">
                    <form action={deactivateRate} className="flex items-center gap-2">
                      <input type="hidden" name="id" value={plan.id} />
                      <input name="reason" required placeholder="motivo" className="w-32 rounded-lg border border-stone-300 px-2 py-1" />
                      <button type="submit" className="rounded-lg border border-stone-300 px-2 py-1 hover:bg-stone-100">
                        Ritira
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
