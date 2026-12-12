import { createRateAdjustment, createRatePlan, deactivateRate, deactivateRateAdjustment } from '@/app/actions';
import { apiFetch } from '@/lib/api';
import type { RateAdjustmentDto, RatePlanDto, RateQuoteDto, RoomDto } from '@resmart/contracts';
export default async function RatesPage({
  searchParams
}: {
  searchParams: Promise<{ roomId?: string; from?: string; to?: string; occupancy?: string; error?: string }>;
}) {
  const sp = await searchParams;
  const [plans, rooms, adjustments] = await Promise.all([apiFetch<RatePlanDto[]>('/rates'), apiFetch<RoomDto[]>('/rooms'), apiFetch<RateAdjustmentDto[]>('/rates/adjustments')]);

  const planList = plans.status === 200 ? plans.data : [];
  const roomList = rooms.status === 200 ? rooms.data : [];
  const adjustmentList = adjustments.status === 200 ? adjustments.data : [];
  const roomName = new Map(roomList.map((r) => [r.id, r.name]));

  let quote: RateQuoteDto | null = null;
  if (sp.roomId && sp.from && sp.to) {
    const res = await apiFetch<RateQuoteDto>(
      `/rates/quote?roomId=${encodeURIComponent(sp.roomId)}&checkIn=${encodeURIComponent(sp.from)}&checkOut=${encodeURIComponent(sp.to)}&occupancy=${encodeURIComponent(sp.occupancy ?? "1")}`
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
        <form action={createRatePlan} data-testid="flat-plan-form" className="flex flex-wrap items-end gap-3">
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
        <h3 className="mb-3 text-sm font-semibold uppercase tracking-wide text-stone-500">Nuovo piano derivato</h3>
        <p className="mb-3 text-xs text-stone-500">
          Il prezzo deriva da un piano esistente con differenza fissa o percentuale e arrotondamento esplicito;
          il preventivo lo ricalcola ogni notte e non lo memorizza.
        </p>
        <form action={createRatePlan} data-testid="derived-plan-form" className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1 text-sm">
            Nome
            <input name="name" required placeholder="Non rimborsabile" className="rounded-lg border border-stone-300 px-3 py-2" />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Camera
            <select name="roomId" defaultValue="" className="min-w-36 rounded-lg border border-stone-300 px-3 py-2">
              <option value="">Tutta la struttura</option>
              {roomList.map((room) => (
                <option key={room.id} value={room.id}>{room.name}</option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Piano base
            <select name="derivationBasePlanId" required data-testid="derivation-base" defaultValue="" className="min-w-40 rounded-lg border border-stone-300 px-3 py-2">
              <option value="" disabled>Seleziona un piano</option>
              {planList.filter((p) => p.amount !== null).map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Tipo
            <select name="derivationKind" defaultValue="percent" className="rounded-lg border border-stone-300 px-3 py-2">
              <option value="percent">Percentuale</option>
              <option value="fixed">Importo fisso per notte</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Valore (percentuale o EUR)
            <input name="derivationValue" type="number" step="0.01" required placeholder="10 oppure -10" className="w-36 rounded-lg border border-stone-300 px-3 py-2" />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Arrotondamento
            <select name="rounding" defaultValue="none" className="rounded-lg border border-stone-300 px-3 py-2">
              <option value="none">Nessuno</option>
              <option value="up">Per eccesso</option>
              <option value="down">Per difetto</option>
              <option value="nearest">Al piu vicino</option>
            </select>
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
            Priorita
            <input name="priority" type="number" min="0" defaultValue="0" className="w-20 rounded-lg border border-stone-300 px-3 py-2" />
          </label>
          <button type="submit" className="rounded-lg bg-stone-900 px-4 py-2 text-white hover:bg-stone-700">
            Aggiungi piano derivato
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
          <label className="flex flex-col gap-1 text-sm">
            Ospiti
            <input name="occupancy" type="number" min="1" max="10" defaultValue={sp.occupancy ?? '1'} className="w-20 rounded-lg border border-stone-300 px-3 py-2" />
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
            <p className="text-sm">Subtotale notti: {euro(quote.subtotal.amount)} EUR</p>
            {quote.adjustments.length > 0 ? (
              <table className="w-full text-left text-sm" data-testid="quote-adjustments">
                <thead className="text-stone-500">
                  <tr>
                    <th className="py-1 font-medium">Supplemento / sconto</th>
                    <th className="py-1 font-medium">Dettaglio</th>
                    <th className="py-1 font-medium">Importo</th>
                  </tr>
                </thead>
                <tbody>
                  {quote.adjustments.map((line) => (
                    <tr key={line.adjustmentId} className="border-t border-stone-100">
                      <td className="py-1.5">{line.name}</td>
                      <td className="py-1.5 text-stone-500">{line.detail}</td>
                      <td className="py-1.5">{euro(line.amount.amount)} EUR</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="text-sm text-stone-500">Nessun supplemento o sconto applicato.</p>
            )}
            <p className="text-sm font-medium" data-testid="quote-total">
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

      <section className='rounded-xl border border-stone-200 bg-white p-4'>
        <h3 className='mb-1 text-sm font-semibold uppercase tracking-wide text-stone-500'>Supplementi e sconti (non fiscale)</h3>
        <p className='mb-3 text-xs text-stone-500'>
          Regole esplicite applicate dal loader unico del preventivo: il totale esposto e sempre subtotale piu righe. Imposte e aliquote restano fuori perimetro (B.6).
        </p>
        <form action={createRateAdjustment} data-testid='adjustment-form' className='flex flex-wrap items-end gap-3'>
          <label className='flex flex-col gap-1 text-sm'>
            Tipo
            <select name='kind' defaultValue='occupancy_supplement' className='rounded-lg border border-stone-300 px-3 py-2'>
              <option value='occupancy_supplement'>Supplemento occupazione</option>
              <option value='discount'>Sconto / promozione</option>
            </select>
          </label>
          <label className='flex flex-col gap-1 text-sm'>
            Nome regola
            <input name='name' required placeholder='Terzo letto' className='rounded-lg border border-stone-300 px-3 py-2' />
          </label>
          <label className='flex flex-col gap-1 text-sm'>
            Camera
            <select name='roomId' defaultValue='' className='min-w-36 rounded-lg border border-stone-300 px-3 py-2'>
              <option value=''>Tutta la struttura</option>
              {roomList.map((room) => (
                <option key={room.id} value={room.id}>
                  {room.name}
                </option>
              ))}
            </select>
          </label>
          <label className='flex flex-col gap-1 text-sm'>
            Dal
            <input name='validFrom' type='date' required className='rounded-lg border border-stone-300 px-3 py-2' />
          </label>
          <label className='flex flex-col gap-1 text-sm'>
            Al
            <input name='validTo' type='date' required className='rounded-lg border border-stone-300 px-3 py-2' />
          </label>
          <label className='flex flex-col gap-1 text-sm'>
            Min notti
            <input name='minNights' type='number' min='1' className='w-20 rounded-lg border border-stone-300 px-3 py-2' />
          </label>
          <label className='flex flex-col gap-1 text-sm'>
            Persone incluse
            <input name='includedOccupancy' type='number' min='0' max='10' defaultValue='2' className='w-24 rounded-lg border border-stone-300 px-3 py-2' />
          </label>
          <label className='flex flex-col gap-1 text-sm'>
            Extra per persona (EUR)
            <input name='extraPerson' type='number' min='0' step='0.01' placeholder='30.00' className='w-32 rounded-lg border border-stone-300 px-3 py-2' />
          </label>
          <label className='flex flex-col gap-1 text-sm'>
            Sconto %
            <input name='percent' type='number' min='1' max='100' className='w-20 rounded-lg border border-stone-300 px-3 py-2' />
          </label>
          <label className='flex flex-col gap-1 text-sm'>
            Sconto fisso (EUR/notte)
            <input name='amount' type='number' min='0' step='0.01' className='w-28 rounded-lg border border-stone-300 px-3 py-2' />
          </label>
          <label className='flex flex-col gap-1 text-sm'>
            Max occupazione
            <input name='maxOccupancy' type='number' min='1' max='10' className='w-24 rounded-lg border border-stone-300 px-3 py-2' />
          </label>
          <button type='submit' className='rounded-lg bg-stone-900 px-4 py-2 text-white hover:bg-stone-700'>
            Aggiungi regola
          </button>
        </form>
      </section>

      <section className='overflow-x-auto rounded-xl border border-stone-200 bg-white'>
        <table className='w-full text-left text-sm'>
          <thead className='border-b border-stone-200 text-stone-500'>
            <tr>
              <th className='px-4 py-3 font-medium'>Regola</th>
              <th className='px-4 py-3 font-medium'>Tipo</th>
              <th className='px-4 py-3 font-medium'>Ambito</th>
              <th className='px-4 py-3 font-medium'>Condizioni</th>
              <th className='px-4 py-3 font-medium'>Effetto</th>
              <th className='px-4 py-3 font-medium'>Ritira</th>
            </tr>
          </thead>
          <tbody>
            {adjustmentList.length === 0 ? (
              <tr>
                <td colSpan={6} className='px-4 py-6 text-center text-stone-500'>
                  Nessun supplemento o sconto attivo.
                </td>
              </tr>
            ) : (
              adjustmentList.map((rule) => (
                <tr key={rule.id} data-testid='adjustment-row' className='border-b border-stone-100 last:border-0'>
                  <td className='px-4 py-3 font-medium'>{rule.name}</td>
                  <td className='px-4 py-3'>{rule.kind === 'occupancy_supplement' ? 'Supplemento' : 'Sconto'}</td>
                  <td className='px-4 py-3'>{rule.roomId ? roomName.get(rule.roomId) ?? rule.roomId : 'Struttura'}</td>
                  <td className='px-4 py-3'>
                    {rule.validFrom} - {rule.validTo}
                    {rule.minNights ? ' | min ' + rule.minNights + ' notti' : ''}
                  </td>
                  <td className='px-4 py-3'>
                    {rule.kind === 'occupancy_supplement'
                      ? 'oltre ' + (rule.includedOccupancy ?? 0) + ' persone: ' + euro(rule.extraPerson?.amount ?? 0) + ' EUR/persona/notte'
                      : rule.percent !== null
                        ? rule.percent + '% sul subtotale'
                        : euro(rule.amount?.amount ?? 0) + ' EUR/notte'}
                  </td>
                  <td className='px-4 py-3'>
                    <form action={deactivateRateAdjustment} className='flex items-center gap-2'>
                      <input type='hidden' name='id' value={rule.id} />
                      <input name='reason' required placeholder='motivo' className='w-28 rounded-lg border border-stone-300 px-2 py-1' />
                      <button type='submit' className='rounded-lg border border-stone-300 px-2 py-1 hover:bg-stone-100'>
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
                    {plan.amount ? (
                      euro(plan.amount.amount) + ' EUR'
                    ) : plan.derivation ? (
                      <span className="text-stone-600">
                        {(plan.derivation.kind === 'percent' ? plan.derivation.value + '%' : euro(plan.derivation.value) + ' EUR') + ' da ' + (planList.find((p) => p.id === plan.derivation?.basePlanId)?.name ?? 'piano base')}
                      </span>
                    ) : (
                      <span className="text-stone-400">-</span>
                    )}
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
