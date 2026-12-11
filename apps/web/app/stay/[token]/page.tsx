import { apiFetch } from '@/lib/api';

import { saveArrival, sendRequest } from './actions';

interface StayPortalDto {
  hotelName: string;
  guestName: string;
  roomName: string;
  checkIn: string;
  checkOut: string;
  state: string;
  arrivalTime: string | null;
  notes: string | null;
  requests: { id: string; kind: string; note: string | null; status: string; createdAt: string }[];
}

const KIND_LABEL: Record<string, string> = {
  late_checkin: 'Check-in tardivo',
  extra_bed: 'Letto aggiuntivo',
  crib: 'Culla',
  transfer: 'Transfer',
  other: 'Altro'
};

const STATE_LABEL: Record<string, string> = {
  provisional: 'In attesa di conferma',
  confirmed: 'Confermata',
  cancelled: 'Annullata',
  no_show: 'No-show',
  completed: 'Conclusa'
};

export default async function StayPortalPage({
  params,
  searchParams
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ saved?: string; sent?: string; error?: string }>;
}) {
  const { token } = await params;
  const sp = await searchParams;
  const stay = await apiFetch<StayPortalDto>(`/public/stay/${encodeURIComponent(token)}`);

  if (stay.status !== 200) {
    return (
      <main className="mx-auto max-w-2xl p-8">
        <h1 className="text-2xl font-semibold">Soggiorno non trovato</h1>
        <p className="mt-2 text-stone-600">Il link potrebbe essere scaduto o incompleto.</p>
      </main>
    );
  }

  const data = stay.data;
  const closed = !['provisional', 'confirmed'].includes(data.state);

  return (
    <main className="mx-auto flex max-w-2xl flex-col gap-6 p-8">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold">{data.hotelName}</h1>
        <p className="text-sm text-stone-600">
          Ciao {data.guestName} · {data.roomName} · {data.checkIn} → {data.checkOut}
        </p>
        <p className="text-sm text-stone-600">Stato prenotazione: {STATE_LABEL[data.state] ?? data.state}</p>
      </header>

      {sp.saved ? (
        <p role="status" className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          Orario di arrivo salvato.
        </p>
      ) : null}
      {sp.sent ? (
        <p role="status" className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          Richiesta inviata alla reception.
        </p>
      ) : null}
      {sp.error ? (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          Non è stato possibile salvare: controlla i dati e riprova.
        </p>
      ) : null}

      <section className="rounded-xl border border-stone-200 bg-white p-4">
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-stone-500">Il tuo arrivo</h2>
        {closed ? (
          <p className="text-sm text-stone-600">La prenotazione non accetta più modifiche.</p>
        ) : (
          <form action={saveArrival} className="space-y-3 text-sm">
            <input type="hidden" name="token" value={token} />
            <label className="flex flex-col gap-1">
              Orario previsto
              <input
                name="arrivalTime"
                type="time"
                required
                defaultValue={data.arrivalTime ?? ''}
                className="rounded-lg border border-stone-300 px-3 py-2"
              />
            </label>
            <label className="flex flex-col gap-1">
              Note per la reception
              <textarea
                name="notes"
                rows={2}
                defaultValue={data.notes ?? ''}
                className="rounded-lg border border-stone-300 px-3 py-2"
              />
            </label>
            <button type="submit" className="rounded-lg bg-stone-900 px-4 py-2 text-white hover:bg-stone-700">
              Salva orario
            </button>
          </form>
        )}
        {data.arrivalTime ? (
          <p className="mt-2 text-sm text-stone-600">Arrivo dichiarato: {data.arrivalTime}</p>
        ) : null}
      </section>

      <section className="rounded-xl border border-stone-200 bg-white p-4">
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-stone-500">Richieste</h2>
        {closed ? null : (
          <form action={sendRequest} className="mb-4 flex flex-wrap items-end gap-3 text-sm">
            <input type="hidden" name="token" value={token} />
            <label className="flex flex-col gap-1">
              Cosa ti serve
              <select name="kind" className="rounded-lg border border-stone-300 px-3 py-2">
                <option value="late_checkin">Check-in tardivo</option>
                <option value="extra_bed">Letto aggiuntivo</option>
                <option value="crib">Culla</option>
                <option value="transfer">Transfer</option>
                <option value="other">Altro</option>
              </select>
            </label>
            <label className="flex flex-1 flex-col gap-1">
              Dettagli
              <input name="note" className="rounded-lg border border-stone-300 px-3 py-2" placeholder="facoltativo" />
            </label>
            <button type="submit" className="rounded-lg border border-stone-300 px-4 py-2 hover:bg-stone-50">
              Invia richiesta
            </button>
          </form>
        )}

        {data.requests.length === 0 ? (
          <p className="text-sm text-stone-500">Nessuna richiesta inviata.</p>
        ) : (
          <ul className="space-y-2 text-sm">
            {data.requests.map((request) => (
              <li key={request.id} className="flex items-center justify-between border-b border-stone-100 pb-2 last:border-0">
                <span>
                  {KIND_LABEL[request.kind] ?? request.kind}
                  {request.note ? ` — ${request.note}` : ''}
                </span>
                <span className={request.status === 'open' ? 'text-amber-700' : 'text-emerald-700'}>
                  {request.status === 'open' ? 'In attesa' : request.status === 'done' ? 'Gestita' : 'Rifiutata'}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
