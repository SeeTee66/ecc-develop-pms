import { applyCalendarBatch } from '@/app/actions';
import { FormAlert } from '@/components/form-alert';
import { PageHeader } from '@/components/page-header';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { apiFetch } from '@/lib/api';
import { BATCH_KINDS, buildBatchPayload, type BatchFields } from '@/lib/calendar-batch';
import { nativeSelectClass } from '@/lib/ui';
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
      <PageHeader
        title="Calendario prezzi e restrizioni"
        description="Modifica in blocco prezzi e restrizioni per un intervallo, con anteprima e confronto notte per notte prima di applicare. Il batch scrive solo le regole interne del PMS: nessun canale esterno viene dichiarato sincronizzato. FR-06-06."
      />

      {sp.applied ? (
        <p className="rounded-lg border border-success/30 bg-success/10 px-3 py-2 text-sm text-success" data-testid="batch-applied">
          Batch applicato: {sp.applied} notti/regole scritte.
        </p>
      ) : null}
      {sp.error || previewError ? (
        <FormAlert>
          {sp.error === 'stale' || previewError === 'stale'
            ? 'Il calendario è cambiato dopo l’anteprima: ricarica il confronto e riapplica.'
            : previewError === 'unsupported'
              ? 'Una variazione percentuale richiede una singola camera: sulla struttura usa un prezzo assoluto.'
              : 'Operazione non riuscita: verifica date, importo e tipo di modifica.'}
        </FormAlert>
      ) : null}

      <Card>
        <CardContent>
          <form method="get" className="flex flex-wrap items-end gap-3 text-sm">
            <div className="flex flex-col gap-2">
              <Label htmlFor="calendar-room">Camera</Label>
              <select id="calendar-room" name="roomId" defaultValue={fields.roomId} className={`${nativeSelectClass} min-w-44`}>
                <option value="">Tutta la struttura</option>
                {roomList.map((room) => (
                  <option key={room.id} value={room.id}>
                    {room.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="calendar-from">Dal</Label>
              <Input id="calendar-from" name="from" type="date" defaultValue={fields.dateFrom} required />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="calendar-to">Al</Label>
              <Input id="calendar-to" name="to" type="date" defaultValue={fields.dateTo} required />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="calendar-kind">Tipo di modifica</Label>
              <select id="calendar-kind" name="kind" defaultValue={fields.kind} className={`${nativeSelectClass} min-w-56`}>
                {BATCH_KINDS.map((kind) => (
                  <option key={kind.value} value={kind.value}>
                    {kind.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="calendar-amount">Importo (EUR)</Label>
              <Input
                id="calendar-amount"
                name="amountEuros"
                type="number"
                min="1"
                step="0.01"
                defaultValue={fields.amountEuros}
                placeholder="120.00"
                className="w-32"
              />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="calendar-delta">Variazione %</Label>
              <Input
                id="calendar-delta"
                name="deltaPct"
                type="number"
                min="-95"
                max="500"
                step="1"
                defaultValue={fields.deltaPct}
                placeholder="10"
                className="w-24"
              />
            </div>
            <Button type="submit">Anteprima</Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardContent>
          <form method="get" className="flex flex-wrap items-end gap-3 text-sm" data-testid="restriction-batch-form">
            <h3 className="w-full text-sm font-semibold uppercase tracking-wide text-muted-foreground">
              Restrizioni dell’intervallo
            </h3>
            <input type="hidden" name="from" value={fields.dateFrom} />
            <input type="hidden" name="to" value={fields.dateTo} />
            <input type="hidden" name="roomId" value={fields.roomId} />
            <input type="hidden" name="kind" value={fields.kind.startsWith('restrictions') ? fields.kind : 'restrictions_set'} />
            <div className="flex flex-col gap-2">
              <Label htmlFor="batch-channel">Canale</Label>
              <select id="batch-channel" name="channel" defaultValue={fields.channel} className={`${nativeSelectClass} min-w-44`}>
                <option value="all">Tutti i canali</option>
                <option value="direct">Front desk / diretto</option>
                <option value="booking_engine">Booking engine</option>
              </select>
            </div>
            <label className="flex items-center gap-2 pb-2">
              <input type="checkbox" name="stopSell" defaultChecked={fields.stopSell} /> Stop-sell
            </label>
            <div className="flex flex-col gap-2">
              <Label htmlFor="batch-min-stay">Min notti</Label>
              <Input id="batch-min-stay" name="minStay" type="number" min="1" defaultValue={fields.minStay} className="w-24" />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="batch-max-stay">Max notti</Label>
              <Input id="batch-max-stay" name="maxStay" type="number" min="1" defaultValue={fields.maxStay} className="w-24" />
            </div>
            <label className="flex items-center gap-2 pb-2">
              <input type="checkbox" name="closedToArrival" defaultChecked={fields.closedToArrival} /> Chiuso in arrivo
            </label>
            <label className="flex items-center gap-2 pb-2">
              <input type="checkbox" name="closedToDeparture" defaultChecked={fields.closedToDeparture} /> Chiuso in partenza
            </label>
            <div className="flex flex-col gap-2">
              <Label htmlFor="batch-min-advance">Anticipo minimo (gg)</Label>
              <Input id="batch-min-advance" name="minAdvanceDays" type="number" min="0" defaultValue={fields.minAdvanceDays} className="w-24" />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="batch-max-advance">Anticipo massimo (gg)</Label>
              <Input id="batch-max-advance" name="maxAdvanceDays" type="number" min="0" defaultValue={fields.maxAdvanceDays} className="w-24" />
            </div>
            <Button type="submit" variant="outline">
              Anteprima restrizioni
            </Button>
          </form>
        </CardContent>
      </Card>

      {preview ? (
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle>
                Anteprima — {kindLabel} · {preview.scope.label}
              </CardTitle>
              <p className="text-sm text-muted-foreground" data-testid="preview-span">
                {preview.span.from} → {preview.span.to} ({preview.span.days} giorni, {preview.scope.roomsAffected} camere)
              </p>
            </div>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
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
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Notte</TableHead>
                      <TableHead>Prezzo attuale</TableHead>
                      <TableHead>Proposto</TableHead>
                      <TableHead>Differenza</TableHead>
                      <TableHead>Esito</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {preview.price.nights.map((night) => (
                      <TableRow key={night.date} data-testid="preview-price-row">
                        <TableCell>{night.date}</TableCell>
                        <TableCell>
                          {night.currentAmount ? euro(night.currentAmount.amount) : night.mixedPrices ? 'prezzi diversi' : '—'}
                        </TableCell>
                        <TableCell>{night.overrideAfter ? euro(night.overrideAfter.amount) : '—'}</TableCell>
                        <TableCell>{night.delta ? euro(night.delta.amount) : '—'}</TableCell>
                        <TableCell>{ACTION_LABEL[night.action] ?? night.action}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            ) : null}

            {preview.restrictions ? (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Data</TableHead>
                    <TableHead>Canale</TableHead>
                    <TableHead>Prima</TableHead>
                    <TableHead>Dopo</TableHead>
                    <TableHead>Esito</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {preview.restrictions.rows.map((row) => (
                    <TableRow key={`${row.date}-${row.channel}`} data-testid="preview-restriction-row">
                      <TableCell>{row.date}</TableCell>
                      <TableCell>{CHANNEL_LABEL[row.channel] ?? row.channel}</TableCell>
                      <TableCell>{restrictionText(row.before)}</TableCell>
                      <TableCell>{restrictionText(row.after)}</TableCell>
                      <TableCell>{ACTION_LABEL[row.action] ?? row.action}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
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
              <div className="flex min-w-64 flex-col gap-2 text-sm">
                <Label htmlFor="calendar-reason">Motivo</Label>
                <Input id="calendar-reason" name="reason" required placeholder="Alta stagione, pickup, chiusura canale…" />
              </div>
              <Button type="submit">Applica modifica</Button>
            </form>
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>
            Prezzi espliciti nel periodo ({fields.roomId ? 'camera selezionata' : 'struttura'})
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-2">
          {storedRows.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nessun prezzo esplicito registrato per questo intervallo.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Data</TableHead>
                  <TableHead>Prezzo</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {storedRows.map((row) => (
                  <TableRow key={row.id} data-testid="calendar-rate-row">
                    <TableCell>{row.stayDate}</TableCell>
                    <TableCell>
                      {euro(row.amount.amount)} {row.amount.currency}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
          {isPriceKind ? null : (
            <p className="text-xs text-muted-foreground">Le restrizioni dell’intervallo sono in “Restrizioni”.</p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
