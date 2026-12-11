import type { CalendarBatchPayload } from '@resmart/contracts';

/**
 * Form → batch payload (FR-06-06). Shared by the preview page (GET params) and
 * the apply action (POST form) so the comparison and the write describe the
 * same request; the preview token is what guarantees it stays true.
 */
export type BatchKind =
  | 'price_set'
  | 'price_percent'
  | 'price_remove'
  | 'restrictions_set'
  | 'restrictions_remove';

export const BATCH_KINDS: { value: BatchKind; label: string }[] = [
  { value: 'price_set', label: 'Prezzo assoluto' },
  { value: 'price_percent', label: 'Variazione percentuale' },
  { value: 'price_remove', label: 'Rimuovi prezzo esplicito' },
  { value: 'restrictions_set', label: 'Aggiungi/modifica restrizioni' },
  { value: 'restrictions_remove', label: 'Rimuovi restrizioni' }
];

export interface BatchFields {
  roomId: string;
  dateFrom: string;
  dateTo: string;
  kind: string;
  amountEuros: string;
  deltaPct: string;
  channel: string;
  stopSell: boolean;
  minStay: string;
  maxStay: string;
  closedToArrival: boolean;
  closedToDeparture: boolean;
  minAdvanceDays: string;
  maxAdvanceDays: string;
}

function integerOrNull(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? Math.trunc(value) : null;
}

export type BatchBuildResult =
  | { ok: true; body: CalendarBatchPayload }
  | { ok: false; error: 'invalid' | 'unsupported' };

/** Build the request body, refusing locally what the API would refuse anyway. */
export function buildBatchPayload(fields: BatchFields): BatchBuildResult {
  const kind = fields.kind as BatchKind;
  if (!fields.dateFrom || !fields.dateTo) return { ok: false, error: 'invalid' };
  if (fields.dateTo < fields.dateFrom) return { ok: false, error: 'invalid' };

  const roomId = fields.roomId || null;
  const base = { roomId, dateFrom: fields.dateFrom, dateTo: fields.dateTo };

  if (kind === 'price_set') {
    const euros = Number(fields.amountEuros.replace(',', '.'));
    if (!Number.isFinite(euros) || euros <= 0) return { ok: false, error: 'invalid' };
    return { ok: true, body: { ...base, price: { kind: 'set', amount: { amount: Math.round(euros * 100), currency: 'EUR' } } } };
  }

  if (kind === 'price_percent') {
    const deltaPct = Number(fields.deltaPct);
    if (!Number.isInteger(deltaPct) || deltaPct < -95 || deltaPct > 500) return { ok: false, error: 'invalid' };
    // A percent change needs one effective price to grow from: only a room has one.
    if (roomId === null) return { ok: false, error: 'unsupported' };
    return { ok: true, body: { ...base, price: { kind: 'percent', deltaPct } } };
  }

  if (kind === 'price_remove') {
    return { ok: true, body: { ...base, price: { kind: 'remove' } } };
  }

  const channel = (fields.channel || 'all') as 'all' | 'direct' | 'booking_engine';

  if (kind === 'restrictions_remove') {
    return { ok: true, body: { ...base, restrictions: { kind: 'remove', channel } } };
  }

  if (kind === 'restrictions_set') {
    const restrictions: NonNullable<CalendarBatchPayload['restrictions']> = {
      kind: 'set',
      channel,
      stopSell: fields.stopSell,
      closedToArrival: fields.closedToArrival,
      closedToDeparture: fields.closedToDeparture
    };
    if (fields.minStay.trim()) restrictions.minStay = integerOrNull(fields.minStay);
    if (fields.maxStay.trim()) restrictions.maxStay = integerOrNull(fields.maxStay);
    if (fields.minAdvanceDays.trim()) restrictions.minAdvanceDays = integerOrNull(fields.minAdvanceDays);
    if (fields.maxAdvanceDays.trim()) restrictions.maxAdvanceDays = integerOrNull(fields.maxAdvanceDays);
    if (
      !restrictions.stopSell &&
      !restrictions.closedToArrival &&
      !restrictions.closedToDeparture &&
      restrictions.minStay == null &&
      restrictions.maxStay == null &&
      restrictions.minAdvanceDays == null &&
      restrictions.maxAdvanceDays == null
    ) {
      return { ok: false, error: 'invalid' };
    }
    return { ok: true, body: { ...base, restrictions } };
  }

  return { ok: false, error: 'invalid' };
}

export function fieldsFromFormData(formData: FormData): BatchFields {
  const value = (name: string): string => String(formData.get(name) ?? '');
  const checked = (name: string): boolean => formData.get(name) === 'on';
  return {
    roomId: value('roomId'),
    dateFrom: value('dateFrom'),
    dateTo: value('dateTo'),
    kind: value('kind'),
    amountEuros: value('amountEuros'),
    deltaPct: value('deltaPct'),
    channel: value('channel'),
    stopSell: checked('stopSell'),
    minStay: value('minStay'),
    maxStay: value('maxStay'),
    closedToArrival: checked('closedToArrival'),
    closedToDeparture: checked('closedToDeparture'),
    minAdvanceDays: value('minAdvanceDays'),
    maxAdvanceDays: value('maxAdvanceDays')
  };
}

export function queryString(fields: BatchFields, extra: Record<string, string> = {}): string {
  const params = new URLSearchParams();
  params.set('roomId', fields.roomId);
  params.set('from', fields.dateFrom);
  params.set('to', fields.dateTo);
  params.set('kind', fields.kind);
  if (fields.amountEuros) params.set('amountEuros', fields.amountEuros);
  if (fields.deltaPct) params.set('deltaPct', fields.deltaPct);
  if (fields.channel) params.set('channel', fields.channel);
  if (fields.stopSell) params.set('stopSell', '1');
  if (fields.minStay) params.set('minStay', fields.minStay);
  if (fields.maxStay) params.set('maxStay', fields.maxStay);
  if (fields.closedToArrival) params.set('closedToArrival', '1');
  if (fields.closedToDeparture) params.set('closedToDeparture', '1');
  if (fields.minAdvanceDays) params.set('minAdvanceDays', fields.minAdvanceDays);
  if (fields.maxAdvanceDays) params.set('maxAdvanceDays', fields.maxAdvanceDays);
  for (const [key, val] of Object.entries(extra)) params.set(key, val);
  return params.toString();
}
