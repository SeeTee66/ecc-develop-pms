import { DomainError } from './errors';
import { addIsoDays, stayNights } from './rates';

/**
 * Stay restrictions (spec FR-06-03, FR-06-05) — stop-sell, minimum/maximum
 * stay, closed to arrival/departure, minimum/maximum advance booking and
 * channel scope.
 *
 * A restriction is a row for ONE stay date, a room scope (`roomId = null`
 * means the whole property) and ONE channel. Several rows can exist for the
 * same date, so the applicable row is chosen with an explicit, explainable
 * precedence instead of being merged field by field:
 *
 *   room + channel  >  room + all  >  property + channel  >  property + all
 *
 * The most specific row wins as a whole. That keeps "why is this night not
 * sellable" answerable with a single source (FR-06-05) and avoids silent
 * field-level bleed between a property default and a room exception.
 *
 * Semantics used consistently by the API:
 * - stop-sell is evaluated on every occupied night (the check-out day is not a night);
 * - minimum/maximum stay are evaluated on the arrival date;
 * - closed-to-arrival / closed-to-departure are evaluated on check-in / check-out;
 * - advance booking is the distance in days between the property business date
 *   and the arrival date.
 */

export type RestrictionChannel = 'all' | 'direct' | 'booking_engine';

export const RESTRICTION_CHANNELS: readonly RestrictionChannel[] = ['all', 'direct', 'booking_engine'];

export interface DateRestriction {
  stayDate: string; // YYYY-MM-DD
  roomId: string | null; // null = whole property
  channel: RestrictionChannel;
  stopSell: boolean;
  minStay: number | null;
  maxStay: number | null;
  closedToArrival: boolean;
  closedToDeparture: boolean;
  minAdvanceDays: number | null;
  maxAdvanceDays: number | null;
}

export type RestrictionCode =
  | 'STOP_SELL'
  | 'CLOSED_TO_ARRIVAL'
  | 'CLOSED_TO_DEPARTURE'
  | 'MIN_STAY'
  | 'MAX_STAY'
  | 'MIN_ADVANCE'
  | 'MAX_ADVANCE';

export interface RestrictionViolation {
  code: RestrictionCode;
  date: string;
  message: string;
}

export type DateRestrictionInput = Omit<DateRestriction, 'stayDate'>;

/** Refuse a restriction row that could not be explained (FR-06-05). */
export function assertDateRestriction(r: DateRestrictionInput): void {
  if (!RESTRICTION_CHANNELS.includes(r.channel)) {
    throw new DomainError(`unknown restriction channel "${r.channel}"`, 'INVALID_RESTRICTION');
  }
  const positiveNights = (value: number, field: string) => {
    if (!Number.isInteger(value) || value < 1) {
      throw new DomainError(`${field} must be an integer >= 1 night`, 'INVALID_RESTRICTION');
    }
  };
  if (r.minStay !== null) positiveNights(r.minStay, 'minStay');
  if (r.maxStay !== null) positiveNights(r.maxStay, 'maxStay');
  if (r.minStay !== null && r.maxStay !== null && r.maxStay < r.minStay) {
    throw new DomainError('maxStay cannot be lower than minStay', 'INVALID_RESTRICTION');
  }
  const nonNegativeDays = (value: number, field: string) => {
    if (!Number.isInteger(value) || value < 0) {
      throw new DomainError(`${field} must be an integer >= 0 days`, 'INVALID_RESTRICTION');
    }
  };
  if (r.minAdvanceDays !== null) nonNegativeDays(r.minAdvanceDays, 'minAdvanceDays');
  if (r.maxAdvanceDays !== null) nonNegativeDays(r.maxAdvanceDays, 'maxAdvanceDays');
  if (r.minAdvanceDays !== null && r.maxAdvanceDays !== null && r.maxAdvanceDays < r.minAdvanceDays) {
    throw new DomainError('maxAdvanceDays cannot be lower than minAdvanceDays', 'INVALID_RESTRICTION');
  }
  const setsSomething =
    r.stopSell ||
    r.closedToArrival ||
    r.closedToDeparture ||
    r.minStay !== null ||
    r.maxStay !== null ||
    r.minAdvanceDays !== null ||
    r.maxAdvanceDays !== null;
  if (!setsSomething) {
    throw new DomainError('a restriction must set at least one rule', 'INVALID_RESTRICTION');
  }
}

function specificity(r: DateRestriction): number {
  return (r.roomId === null ? 0 : 2) + (r.channel === 'all' ? 0 : 1);
}

/**
 * The row that governs `stayDate` for this room and channel. Channel `all`
 * matches every channel; a channel-specific row only matches its own channel.
 */
export function resolveRestriction(
  rows: readonly DateRestriction[],
  stayDate: string,
  roomId: string,
  channel: RestrictionChannel
): DateRestriction | null {
  const candidates = rows.filter(
    (r) => r.stayDate === stayDate && (r.roomId === null || r.roomId === roomId) && (r.channel === 'all' || r.channel === channel)
  );
  if (candidates.length === 0) return null;

  let best: DateRestriction = candidates[0]!;
  for (const candidate of candidates.slice(1)) {
    if (specificity(candidate) > specificity(best)) best = candidate;
  }
  const tied = candidates.filter((c) => specificity(c) === specificity(best));
  if (tied.length > 1) {
    throw new DomainError(
      `ambiguous restrictions for ${stayDate} (same scope and channel): ${tied.length} rows`,
      'RESTRICTION_AMBIGUOUS'
    );
  }
  return best ?? null;
}

function diffDays(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00.000Z`) - Date.parse(`${from}T00:00:00.000Z`)) / 86_400_000);
}

export interface StayRestrictionContext {
  roomId: string;
  checkIn: string;
  checkOut: string;
  businessDate: string; // property business date (DEC-05)
  channel: RestrictionChannel;
}

/**
 * Every rule the requested stay breaks, in a stable, explainable order.
 * An empty array means the offer is sellable under the stored restrictions.
 */
export function evaluateStayRestrictions(
  rows: readonly DateRestriction[],
  ctx: StayRestrictionContext
): RestrictionViolation[] {
  const nights = stayNights(ctx.checkIn, ctx.checkOut);
  const violations: RestrictionViolation[] = [];

  for (const night of nights) {
    const rule = resolveRestriction(rows, night, ctx.roomId, ctx.channel);
    if (rule?.stopSell) {
      violations.push({ code: 'STOP_SELL', date: night, message: `stop-sell on ${night}` });
    }
  }

  const arrival = resolveRestriction(rows, ctx.checkIn, ctx.roomId, ctx.channel);
  const departure = resolveRestriction(rows, ctx.checkOut, ctx.roomId, ctx.channel);

  if (arrival?.closedToArrival) {
    violations.push({ code: 'CLOSED_TO_ARRIVAL', date: ctx.checkIn, message: `closed to arrival on ${ctx.checkIn}` });
  }
  if (departure?.closedToDeparture) {
    violations.push({ code: 'CLOSED_TO_DEPARTURE', date: ctx.checkOut, message: `closed to departure on ${ctx.checkOut}` });
  }
  if (arrival?.minStay !== null && arrival?.minStay !== undefined && nights.length < arrival.minStay) {
    violations.push({
      code: 'MIN_STAY',
      date: ctx.checkIn,
      message: `minimum stay ${arrival.minStay} night(s) on ${ctx.checkIn}, requested ${nights.length}`
    });
  }
  if (arrival?.maxStay !== null && arrival?.maxStay !== undefined && nights.length > arrival.maxStay) {
    violations.push({
      code: 'MAX_STAY',
      date: ctx.checkIn,
      message: `maximum stay ${arrival.maxStay} night(s) on ${ctx.checkIn}, requested ${nights.length}`
    });
  }

  const lead = diffDays(ctx.businessDate, ctx.checkIn);
  if (arrival?.minAdvanceDays !== null && arrival?.minAdvanceDays !== undefined && lead < arrival.minAdvanceDays) {
    violations.push({
      code: 'MIN_ADVANCE',
      date: ctx.checkIn,
      message: `minimum advance booking ${arrival.minAdvanceDays} day(s) from ${ctx.businessDate}, arrival in ${lead}`
    });
  }
  if (arrival?.maxAdvanceDays !== null && arrival?.maxAdvanceDays !== undefined && lead > arrival.maxAdvanceDays) {
    violations.push({
      code: 'MAX_ADVANCE',
      date: ctx.checkIn,
      message: `maximum advance booking ${arrival.maxAdvanceDays} day(s) from ${ctx.businessDate}, arrival in ${lead}`
    });
  }

  return violations;
}

/** First date in [from, to) whose resolved rule stops sales, for range views. */
export function firstStopSellDate(
  rows: readonly DateRestriction[],
  from: string,
  to: string,
  roomId: string,
  channel: RestrictionChannel
): string | null {
  let cursor = from;
  while (cursor < to) {
    const rule = resolveRestriction(rows, cursor, roomId, channel);
    if (rule?.stopSell) return cursor;
    cursor = addIsoDays(cursor, 1);
  }
  return null;
}
