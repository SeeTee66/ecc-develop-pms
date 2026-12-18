import { apiFetch } from "@/lib/api";

interface OperationsReportDto {
  from: string;
  to: string;
  housekeeping: {
    total: number;
    pending: number;
    inProgress: number;
    done: number;
    avgCompletionHours: number | null;
    byAssignee: { userId: string | null; name: string; done: number }[];
  };
  forecast: {
    horizonDays: number;
    bookedNights: number;
    projectedNightsLow: number;
    projectedNightsHigh: number;
    availableNights: number;
    method: string;
    generatedAt: string;
    byDay: { date: string; bookedNights: number; lowNights: number; highNights: number; availableNights: number }[];
  };
  segments: { segment: "direct" | "booking_engine" | "group"; reservations: number; roomNights: number; revenue: { amount: number; currency: string } }[];
}

const SEGMENT_LABEL: Record<string, string> = {
  direct: "Diretta",
  booking_engine: "Booking engine",
  group: "Gruppo / contratto"
};

function money(amount: number, currency: string): string {
  return `${(amount / 100).toFixed(2)} ${currency}`;
}


export default async function OperationsPage({
  searchParams
}: {
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  const sp = await searchParams;
  const from = sp.from ?? "";
  const to = sp.to ?? "";
  const report = from && to ? await apiFetch<OperationsReportDto>(`/operations/reports?from=${from}&to=${to}`) : null;

  return (
    <div className="space-y-6">
      <header className="space-y-2">
        <h2 className="text-xl font-semibold">Report operativi</h2>
        <p className="text-sm text-muted-foreground">
          Housekeeping, forecast di occupazione e segmenti. Prenotato e stimato restano separati; i segmenti derivano dai
          legami reali (contratto di gruppo, booking engine, inserimento diretto), non da campi inventati.
        </p>
        <form method="get" className="flex flex-wrap items-end gap-3 text-sm">
          <label className="flex flex-col gap-1">
            Dal
            <input name="from" type="date" defaultValue={from} required className="rounded-lg border border-input px-3 py-2" />
          </label>
          <label className="flex flex-col gap-1">
            Al
            <input name="to" type="date" defaultValue={to} required className="rounded-lg border border-input px-3 py-2" />
          </label>
          <button type="submit" className="rounded-lg bg-primary px-4 py-2 text-primary-foreground hover:bg-primary/85">
            Calcola
          </button>
        </form>
      </header>

      {!report ? (
        <p className="text-sm text-muted-foreground">Scegli un intervallo per calcolare i report.</p>
      ) : report.status > 299 ? (
        <p className="text-sm text-destructive">Report non disponibile: intervallo non valido.</p>
      ) : (
        <>
          <section className="rounded-xl border border-border bg-card p-4">
            <h3 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted-foreground">Housekeeping</h3>
            <p className="text-sm text-foreground/80">
              Attività create nel periodo: <strong data-testid="operations-hk-total">{report.data.housekeeping.total}</strong> · completate:{" "}
              <strong data-testid="operations-hk-done">{report.data.housekeeping.done}</strong> · in corso:{" "}
              {report.data.housekeeping.inProgress} · da fare: {report.data.housekeeping.pending} · tempo medio di chiusura:{" "}
              {report.data.housekeeping.avgCompletionHours === null ? "—" : `${report.data.housekeeping.avgCompletionHours} h`}
            </p>
            {report.data.housekeeping.byAssignee.length > 0 ? (
              <table className="mt-3 w-full text-left text-sm">
                <thead className="border-b border-border text-xs uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="py-2">Assegnatario</th>
                    <th className="py-2">Completate</th>
                  </tr>
                </thead>
                <tbody>
                  {report.data.housekeeping.byAssignee.map((row) => (
                    <tr key={row.userId ?? "none"} className="border-b border-border/60 last:border-0">
                      <td className="py-2">{row.name}</td>
                      <td className="py-2">{row.done}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : null}
          </section>

          <section className="rounded-xl border border-border bg-card p-4">
            <h3 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted-foreground">Forecast occupazione</h3>
            <p className="text-sm text-foreground/80">
              Prenotate: <strong data-testid="operations-forecast-booked">{report.data.forecast.bookedNights}</strong> notti su{" "}
              {report.data.forecast.availableNights} disponibili · proiezione{" "}
              <strong data-testid="operations-forecast-high">{report.data.forecast.projectedNightsHigh}</strong> (intervallo{" "}
              {report.data.forecast.projectedNightsLow}–{report.data.forecast.projectedNightsHigh}).
            </p>
            <p className="mt-1 text-xs text-muted-foreground">{report.data.forecast.method}</p>
            <table className="mt-3 w-full text-left text-sm">
              <thead className="border-b border-border text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="py-2">Data</th>
                  <th className="py-2">Prenotate</th>
                  <th className="py-2">Stima bassa</th>
                  <th className="py-2">Stima alta</th>
                  <th className="py-2">Disponibili</th>
                </tr>
              </thead>
              <tbody>
                {report.data.forecast.byDay.map((day) => (
                  <tr key={day.date} className="border-b border-border/60 last:border-0">
                    <td className="py-2">{day.date}</td>
                    <td className="py-2">{day.bookedNights}</td>
                    <td className="py-2">{day.lowNights}</td>
                    <td className="py-2">{day.highNights}</td>
                    <td className="py-2">{day.availableNights}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <section className="rounded-xl border border-border bg-card p-4">
            <h3 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted-foreground">Segmenti</h3>
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="py-2">Segmento</th>
                  <th className="py-2">Prenotazioni</th>
                  <th className="py-2">Notti</th>
                  <th className="py-2">Ricavo</th>
                </tr>
              </thead>
              <tbody>
                {report.data.segments.map((segment) => (
                  <tr key={segment.segment} className="border-b border-border/60 last:border-0" data-testid={`operations-segment-${segment.segment}`}>
                    <td className="py-2">{SEGMENT_LABEL[segment.segment]}</td>
                    <td className="py-2">{segment.reservations}</td>
                    <td className="py-2">{segment.roomNights}</td>
                    <td className="py-2">{money(segment.revenue.amount, segment.revenue.currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </>
      )}
    </div>
  );
}
