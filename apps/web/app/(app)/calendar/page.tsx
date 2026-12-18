import { applyCalendarBatch } from '@/app/actions';
import { apiFetch } from '@/lib/api';
import { BATCH_KINDS, buildBatchPayload, type BatchFields } from '@/lib/calendar-batch';
import type { CalendarPreviewDto, DateRateDto, MeDto, RoomDto } from '@resmart/contracts';

const euro = (minor: number): string => (minor / 100).toFixed(2);

const ACTION_LABEL: Record<string, string> = {
  create: 'crea',
  update: 'aggiorna',
  remove: 'rimuove',
  unchanged: 'invariato',
  skipped: 'saltato'
};

const CHANNEL_LABEL: Record<string, string> = {
  all: 'Tutti i canali',
  direct: 'Front desk / diretto',
  booking_engine: 'Booking engine'
};

function restrictionText(row: {
  stopSell: boolean;
  minStay: number | null;
  maxStay: number | null;
  closedToArrival: boolean;
  closedToDeparture: boolean;
  minAdvanceDays: number | null;
  maxAdvanceDays: number | null;
} | null): string {
  if (!row) return '—';
  const parts: string[] = [];
  if (row.stopSell) parts.push('stop-sell');
  if (row.minStay !== null) parts.push(`min ${row.minStay}`);
  if (row.maxStay !== null) parts.push(`max ${row.maxStay}`);
  if (row.closedToArrival) parts.push('CTA');
  if (row.closedToDeparture) parts.push('CTD');
  if (row.minAdvanceDays !== null) parts.push(`anticipo ${row.minAdvanceDays}gg`);
  if (row.maxAdvanceDays !== null) parts.push(`max anticipo ${row.maxAdvanceDays}gg`);
  return parts.length ? parts.join(' · ') : 'nessuna regola';
}

export default async function CalendarPage({
  searchParams
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const sp = await searchParams;

  const [rooms, me] = await Promise.all([apiFetch<RoomDto[]>('/rooms'), apiFetch<MeDto>('/me')]);
  const roomList = rooms.status === 200 ? rooms.data : [];
  const businessDate = me.status === 200 ? me.data.tenant.businessDate : '';

  const fields: BatchFields = {
    roomId: sp.roomId ?? '',
    dateFrom: sp.from ?? businessDate,
    dateTo:
      sp.to ??
      (businessDate ? new Date(Date.parse(`${businessDate}T00:00:00.000Z`) + 6 * 86_400_000).toISOString().slice(0, 10) : ''),
    kind: sp.kind ?? 'price_set',
    amountEuros: sp.amountEuros ?? '',
    deltaPct: sp.deltaPct ?? '',
    channel: sp.channel ?? 'all',
    stopSell: sp.stopSell === '1',
    minStay: sp.minStay ?? '',
    maxStay: sp.maxStay ?? '',
    closedToArrival: sp.closedToArrival === '1',
    closedToDeparture: sp.closedToDeparture === '1',
    minAdvanceDays: sp.minAdvanceDays ?? '',
    maxAdvanceDays: sp.maxAdvanceDays ?? ''
  };

  let preview: CalendarPreviewDto | null = null;
  let previewError: string | null = null;
  // Only run the preview once the operator has actually submitted a request:
  // landing on the page must not show a validation error for an empty form.
  if (sp.from && sp.to && sp.kind) {
    const built = buildBatchPayload(fields);
    if (!built.ok) {
      previewError = built.error === 'unsupported' ? 'unsupported' : 'invalid';
    } else {
      const res = await apiFetch<CalendarPreviewDto & { code?: string }>('/calendar/preview', {
        method: 'POST',
        body: JSON.stringify(built.body)
      });
      if (res.status === 200) preview = res.data;
      else previewError = res.data?.code === 'BATCH_SCOPE_UNSUPPORTED' ? 'unsupported' : 'invalid';
    }
  }

  const stored = sp.from && sp.to
    ? await apiFetch<DateRateDto[]>(
        `/calendar?from=${encodeURIComponent(sp.from)}&to=${encodeURIComponent(sp.to)}${fields.roomId ? `&roomId=${encodeURIComponent(fields.roomId)}` : ''}`
      )
    : null;
  const storedRows = stored && stored.status === 200 ? stored.data : [];

  const hiddenFields: [string, string][] = [
    ['roomId', fields.roomId],
    ['dateFrom', fields.dateFrom],
    ['dateTo', fields.dateTo],
    ['kind', fields.kind],
    ['amountEuros', fields.amountEuros],
    ['deltaPct', fields.deltaPct],
    ['channel', fields.channel],
    ['minStay', fields.minStay],
    ['maxStay', fields.maxStay],
    ['minAdvanceDays', fields.minAdvanceDays],
    ['maxAdvanceDays', fields.maxAdvanceDays],
    ...(fields.stopSell ? ([['stopSell', 'on']] as [string, string][]) : []),
    ...(fields.closedToArrival ? ([['closedToArrival', 'on']] as [string, string][]) : []),
    ...(fields.closedToDeparture ? ([['closedToDeparture', 'on']] as [string, string][]) : [])
  ];

  const kindLabel = BATCH_KINDS.find((k) => k.value === fields.kind)?.label ?? fields.kind;
  const isPriceKind = fields.kind.startsWith('price_');
  const summary = preview?.price?.summary ?? preview?.restrictions?.summary ?? null;

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-2">
        <h2 className="text-xl font-semibold">Calendario prezzi e restrizioni</h2>
        <p className="text-sm text-muted-foreground">
          Modifica in blocco prezzi e restrizioni per un intervallo, con anteprima e confronto notte per notte prima di
          applicare. Il batch scrive solo le regole interne del PMS: nessun canale esterno viene dichiarato
          sincronizzato. FR-06-06.
        </p>
        {sp.applied ? (
          <p className="rounded-lg bg-success/10 px-3 py-2 text-sm text-success" data-testid="batch-applied">
            Batch applicato: {sp.applied} notti/regole scritte.
          </p>
        ) : null}
        {sp.error || previewError ? (
          <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {sp.error === 'stale' || previewError === 'stale'
              ? 'Il calendario è cambiato dopo l’anteprima: ricarica il confronto e riapplica.'
              : previewError === 'unsupported'
                ? 'Una variazione percentuale richiede una singola camera: sulla struttura usa un prezzo assoluto.'
                : 'Operazione non riuscita: verifica date, importo e tipo di modifica.'}
          </p>
        ) : null}
      </section>

      <form method="get" className="flex flex-wrap items-end gap-3 rounded-xl border border-border bg-card p-4 text-sm">
        <label className="flex flex-col gap-1">
          Camera
          <select name="roomId" defaultValue={fields.roomId} className="min-w-44 rounded-lg border border-input px-3 py-2">
            <option value="">Tutta la struttura</option>
            {roomList.map((room) => (
              <option key={room.id} value={room.id}>
                {room.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          Dal
          <input name="from" type="date" defaultValue={fields.dateFrom} required className="rounded-lg border border-input px-3 py-2" />
        </label>
        <label className="flex flex-col gap-1">
          Al
          <input name="to" type="date" defaultValue={fields.dateTo} required className="rounded-lg border border-input px-3 py-2" />
        </label>
        <label className="flex flex-col gap-1">
          Tipo di modifica
          <select name="kind" defaultValue={fields.kind} className="min-w-56 rounded-lg border border-input px-3 py-2">
            {BATCH_KINDS.map((kind) => (
              <option key={kind.value} value={kind.value}>
                {kind.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          Importo (EUR)
          <input
            name="amountEuros"
            type="number"
            min="1"
            step="0.01"
            defaultValue={fields.amountEuros}
            placeholder="120.00"
            className="w-32 rounded-lg border border-input px-3 py-2"
          />
        </label>
        <label className="flex flex-col gap-1">
          Variazione %
          <input
            name="deltaPct"
            type="number"
            min="-95"
            max="500"
            step="1"
            defaultValue={fields.deltaPct}
            placeholder="10"
            className="w-24 rounded-lg border border-input px-3 py-2"
          />
        </label>
        <button type="submit" className="rounded-lg bg-primary px-4 py-2 text-primary-foreground hover:bg-primary/85">
          Anteprima
        </button>
      </form>

      <form method="get" className="flex flex-wrap items-end gap-3 rounded-xl border border-border bg-card p-4 text-sm" data-testid="restriction-batch-form">
        <h3 className="w-full text-sm font-semibold uppercase tracking-wide text-muted-foreground">Restrizioni dell’intervallo</h3>
        <input type="hidden" name="from" value={fields.dateFrom} />
        <input type="hidden" name="to" value={fields.dateTo} />
        <input type="hidden" name="roomId" value={fields.roomId} />
        <input type="hidden" name="kind" value={fields.kind.startsWith('restrictions') ? fields.kind : 'restrictions_set'} />
        <label className="flex flex-col gap-1">
          Canale
          <select name="channel" defaultValue={fields.channel} className="min-w-44 rounded-lg border border-input px-3 py-2">
            <option value="all">Tutti i canali</option>
            <option value="direct">Front desk / diretto</option>
            <option value="booking_engine">Booking engine</option>
          </select>
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" name="stopSell" defaultChecked={fields.stopSell} /> Stop-sell
        </label>
        <label className="flex flex-col gap-1">
          Min notti
          <input name="minStay" type="number" min="1" defaultValue={fields.minStay} className="w-24 rounded-lg border border-input px-3 py-2" />
        </label>
        <label className="flex flex-col gap-1">
          Max notti
          <input name="maxStay" type="number" min="1" defaultValue={fields.maxStay} className="w-24 rounded-lg border border-input px-3 py-2" />
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" name="closedToArrival" defaultChecked={fields.closedToArrival} /> Chiuso in arrivo
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" name="closedToDeparture" defaultChecked={fields.closedToDeparture} /> Chiuso in partenza
        </label>
        <label className="flex flex-col gap-1">
          Anticipo minimo (gg)
          <input name="minAdvanceDays" type="number" min="0" defaultValue={fields.minAdvanceDays} className="w-24 rounded-lg border border-input px-3 py-2" />
        </label>
        <label className="flex flex-col gap-1">
          Anticipo massimo (gg)
          <input name="maxAdvanceDays" type="number" min="0" defaultValue={fields.maxAdvanceDays} className="w-24 rounded-lg border border-input px-3 py-2" />
        </label>
        <button type="submit" className="rounded-lg border border-input px-4 py-2 hover:bg-muted">
          Anteprima restrizioni
        </button>
      </form>

      {preview ? (
        <section className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
              Anteprima — {kindLabel} · {preview.scope.label}
            </h3>
            <p className="text-sm text-muted-foreground" data-testid="preview-span">
              {preview.span.from} → {preview.span.to} ({preview.span.days} giorni, {preview.scope.roomsAffected} camere)
            </p>
          </div>

          {summary ? (
            <p className="text-sm text-muted-foreground" data-testid="preview-summary">
              Crea {summary.create} · Aggiorna {summary.update} · Rimuove {summary.remove} · Invariati {summary.unchanged} ·
              Saltati {summary.skipped}
            </p>
          ) : null}

          {preview.price ? (
            <div className="flex flex-col gap-2">
              <p className="text-sm text-muted-foreground">
                Totale variazione: <strong data-testid="preview-total-delta">{euro(preview.price.totalDelta.amount)}</strong>{' '}
                {preview.price.totalDelta.currency}
              </p>
              <table className="w-full text-left text-sm">
                <thead className="text-muted-foreground">
                  <tr>
                    <th className="py-1 font-medium">Notte</th>
                    <th className="py-1 font-medium">Prezzo attuale</th>
                    <th className="py-1 font-medium">Proposto</th>
                    <th className="py-1 font-medium">Differenza</th>
                    <th className="py-1 font-medium">Esito</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.price.nights.map((night) => (
                    <tr key={night.date} data-testid="preview-price-row" className="border-t border-border/60">
                      <td className="py-1">{night.date}</td>
                      <td className="py-1">
                        {night.currentAmount ? euro(night.currentAmount.amount) : night.mixedPrices ? 'prezzi diversi' : '—'}
                      </td>
                      <td className="py-1">{night.overrideAfter ? euro(night.overrideAfter.amount) : '—'}</td>
                      <td className="py-1">{night.delta ? euro(night.delta.amount) : '—'}</td>
                      <td className="py-1">{ACTION_LABEL[night.action] ?? night.action}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}

          {preview.restrictions ? (
            <table className="w-full text-left text-sm">
              <thead className="text-muted-foreground">
                <tr>
                  <th className="py-1 font-medium">Data</th>
                  <th className="py-1 font-medium">Canale</th>
                  <th className="py-1 font-medium">Prima</th>
                  <th className="py-1 font-medium">Dopo</th>
                  <th className="py-1 font-medium">Esito</th>
                </tr>
              </thead>
              <tbody>
                {preview.restrictions.rows.map((row) => (
                  <tr key={`${row.date}-${row.channel}`} data-testid="preview-restriction-row" className="border-t border-border/60">
                    <td className="py-1">{row.date}</td>
                    <td className="py-1">{CHANNEL_LABEL[row.channel] ?? row.channel}</td>
                    <td className="py-1">{restrictionText(row.before)}</td>
                    <td className="py-1">{restrictionText(row.after)}</td>
                    <td className="py-1">{ACTION_LABEL[row.action] ?? row.action}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}

          <p className="text-xs text-muted-foreground" data-testid="preview-channels">
            Canali interni aggiornati: {preview.channels.applied.map((c) => CHANNEL_LABEL[c] ?? c).join(', ')} · canali
            esterni sincronizzati: {preview.channels.externalSynced ? 'sì' : 'no'} — {preview.channels.note}
          </p>

          <form action={applyCalendarBatch} className="flex flex-wrap items-end gap-3 border-t border-border/60 pt-3">
            {hiddenFields.map(([name, value]) => (
              <input key={name} type="hidden" name={name} value={value} />
            ))}
            <input type="hidden" name="previewToken" value={preview.previewToken} />
            <label className="flex flex-col gap-1 text-sm">
              Motivo
              <input name="reason" required className="min-w-64 rounded-lg border border-input px-3 py-2" placeholder="Alta stagione, pickup, chiusura canale…" />
            </label>
            <button type="submit" className="rounded-lg bg-primary px-4 py-2 text-primary-foreground hover:bg-primary/85">
              Applica modifica
            </button>
          </form>
        </section>
      ) : null}

      <section className="rounded-xl border border-border bg-card p-4">
        <h3 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
          Prezzi espliciti nel periodo ({fields.roomId ? 'camera selezionata' : 'struttura'})
        </h3>
        {storedRows.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nessun prezzo esplicito registrato per questo intervallo.</p>
        ) : (
          <table className="w-full text-left text-sm">
            <thead className="text-muted-foreground">
              <tr>
                <th className="py-1 font-medium">Data</th>
                <th className="py-1 font-medium">Prezzo</th>
              </tr>
            </thead>
            <tbody>
              {storedRows.map((row) => (
                <tr key={row.id} data-testid="calendar-rate-row" className="border-t border-border/60">
                  <td className="py-1">{row.stayDate}</td>
                  <td className="py-1">
                    {euro(row.amount.amount)} {row.amount.currency}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {isPriceKind ? null : (
          <p className="mt-2 text-xs text-muted-foreground">Le restrizioni dell’intervallo sono in “Restrizioni”.</p>
        )}
      </section>
    </div>
  );
}
