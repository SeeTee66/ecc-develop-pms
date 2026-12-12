import { apiFetch } from "@/lib/api";
import {
  dismissRestrictionSuggestion,
  dismissRevenueSuggestion,
  generateRestrictionSuggestions,
  generateRevenueSuggestions
} from "@/app/actions";

interface RevenueSuggestionDto {
  id: string;
  roomName: string;
  date: string;
  currentRate: { amount: number; currency: string };
  suggestedRate: { amount: number; currency: string };
  deltaPct: number;
  floor: { amount: number; currency: string };
  ceiling: { amount: number; currency: string };
  occupancy: number;
  pickupNights: number;
  rationale: string;
  status: "open" | "dismissed";
}

interface RestrictionSuggestionDto {
  id: string;
  roomName: string;
  date: string;
  currentMinStay: number | null;
  suggestedMinStay: number;
  occupancy: number;
  pickupNights: number;
  rationale: string;
  status: "open" | "dismissed";
}

function nights(value: number | null): string {
  return value === null ? "nessuna" : `${value} ${value === 1 ? "notte" : "notti"}`;
}

function money(amount: number, currency: string): string {
  return `${(amount / 100).toFixed(2)} ${currency}`;
}

export default async function RevenuePage({
  searchParams
}: {
  searchParams: Promise<{ from?: string; to?: string; error?: string }>;
}) {
  const sp = await searchParams;
  const from = sp.from ?? "";
  const to = sp.to ?? "";
  const suggestions =
    from && to
      ? await apiFetch<RevenueSuggestionDto[]>(`/revenue/suggestions?from=${from}&to=${to}&status=open`)
      : { status: 200, data: [] as RevenueSuggestionDto[] };
  const restrictions =
    from && to
      ? await apiFetch<RestrictionSuggestionDto[]>(`/revenue/restriction-suggestions?from=${from}&to=${to}&status=open`)
      : { status: 200, data: [] as RestrictionSuggestionDto[] };

  return (
    <div className="space-y-6">
      <header className="space-y-2">
        <h2 className="text-xl font-semibold">Revenue assistito</h2>
        <p className="text-sm text-stone-600">
          Suggerimenti di prezzo e di permanenza minima spiegati, calcolati da occupazione e pickup reali. Sono solo
          raccomandazioni: nessuna tariffa e nessuna restrizione viene modificata automaticamente (autonomia A1,
          DEC-07b/DEC-08).
        </p>
        {sp.error ? (
          <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
            Operazione non riuscita: intervallo non valido.
          </p>
        ) : null}
        <form method="get" className="flex flex-wrap items-end gap-3 text-sm">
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
        <form action={generateRevenueSuggestions} className="flex flex-wrap items-end gap-3 text-sm">
          <label className="flex flex-col gap-1">
            Dal
            <input name="from" type="date" defaultValue={from} required className="rounded-lg border border-stone-300 px-3 py-2" />
          </label>
          <label className="flex flex-col gap-1">
            Al
            <input name="to" type="date" defaultValue={to} required className="rounded-lg border border-stone-300 px-3 py-2" />
          </label>
          <button type="submit" className="rounded-lg bg-stone-900 px-4 py-2 text-white hover:bg-stone-700">
            Genera suggerimenti
          </button>
        </form>
      </header>

      <section className="rounded-xl border border-stone-200 bg-white p-4">
        <h3 className="mb-3 text-sm font-semibold uppercase tracking-wide text-stone-500">Raccomandazioni</h3>
        {suggestions.status > 299 ? (
          <p className="text-sm text-red-700">Suggerimenti non disponibili.</p>
        ) : suggestions.data.length === 0 ? (
          <p className="text-sm text-stone-500">Nessun suggerimento per l’intervallo scelto.</p>
        ) : (
          <table className="w-full text-left text-sm">
            <thead className="border-b border-stone-200 text-xs uppercase tracking-wide text-stone-500">
              <tr>
                <th className="py-2">Camera</th>
                <th className="py-2">Data</th>
                <th className="py-2">Attuale</th>
                <th className="py-2">Suggerita</th>
                <th className="py-2">Variazione</th>
                <th className="py-2">Occupazione</th>
                <th className="py-2">Motivazione</th>
                <th className="py-2">Azione</th>
              </tr>
            </thead>
            <tbody>
              {suggestions.data.map((s) => (
                <tr key={s.id} data-testid="revenue-row" className="border-b border-stone-100 last:border-0">
                  <td className="py-2">{s.roomName}</td>
                  <td className="py-2">{s.date}</td>
                  <td className="py-2">{money(s.currentRate.amount, s.currentRate.currency)}</td>
                  <td className="py-2 font-medium">{money(s.suggestedRate.amount, s.suggestedRate.currency)}</td>
                  <td className={`py-2 ${s.deltaPct > 0 ? "text-emerald-700" : "text-amber-700"}`} data-testid="revenue-delta">
                    {s.deltaPct > 0 ? "+" : ""}
                    {s.deltaPct}%
                  </td>
                  <td className="py-2">{Math.round(s.occupancy * 100)}%</td>
                  <td className="max-w-md py-2 text-xs text-stone-600">{s.rationale}</td>
                  <td className="py-2">
                    <form action={dismissRevenueSuggestion}>
                      <input type="hidden" name="id" value={s.id} />
                      <input type="hidden" name="from" value={from} />
                      <input type="hidden" name="to" value={to} />

                      <button type="submit" className="rounded-lg border border-stone-300 px-3 py-1 text-xs hover:bg-stone-50">
                        Ignora
                      </button>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="rounded-xl border border-stone-200 bg-white p-4">
        <h3 className="mb-3 text-sm font-semibold uppercase tracking-wide text-stone-500">Permanenza minima</h3>
        <form action={generateRestrictionSuggestions} className="mb-4 flex flex-wrap items-end gap-3 text-sm">
          <label className="flex flex-col gap-1">
            Dal
            <input name="from" type="date" defaultValue={from} required className="rounded-lg border border-stone-300 px-3 py-2" />
          </label>
          <label className="flex flex-col gap-1">
            Al
            <input name="to" type="date" defaultValue={to} required className="rounded-lg border border-stone-300 px-3 py-2" />
          </label>
          <button type="submit" className="rounded-lg bg-stone-900 px-4 py-2 text-white hover:bg-stone-700">
            Genera restrizioni
          </button>
        </form>
        {restrictions.status > 299 ? (
          <p className="text-sm text-red-700">Suggerimenti di restrizione non disponibili.</p>
        ) : restrictions.data.length === 0 ? (
          <p className="text-sm text-stone-500">Nessun consiglio di permanenza minima per l’intervallo scelto.</p>
        ) : (
          <table className="w-full text-left text-sm">
            <thead className="border-b border-stone-200 text-xs uppercase tracking-wide text-stone-500">
              <tr>
                <th className="py-2">Camera</th>
                <th className="py-2">Data</th>
                <th className="py-2">Minimo attuale</th>
                <th className="py-2">Minimo suggerito</th>
                <th className="py-2">Occupazione</th>
                <th className="py-2">Motivazione</th>
                <th className="py-2">Azione</th>
              </tr>
            </thead>
            <tbody>
              {restrictions.data.map((r) => (
                <tr key={r.id} data-testid="restriction-row" className="border-b border-stone-100 last:border-0">
                  <td className="py-2">{r.roomName}</td>
                  <td className="py-2">{r.date}</td>
                  <td className="py-2">{nights(r.currentMinStay)}</td>
                  <td className="py-2 font-medium" data-testid="restriction-suggested">
                    {nights(r.suggestedMinStay)}
                  </td>
                  <td className="py-2">{Math.round(r.occupancy * 100)}%</td>
                  <td className="max-w-md py-2 text-xs text-stone-600">{r.rationale}</td>
                  <td className="py-2">
                    <form action={dismissRestrictionSuggestion}>
                      <input type="hidden" name="id" value={r.id} />
                      <input type="hidden" name="from" value={from} />
                      <input type="hidden" name="to" value={to} />
                      <button type="submit" className="rounded-lg border border-stone-300 px-3 py-1 text-xs hover:bg-stone-50">
                        Ignora
                      </button>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
