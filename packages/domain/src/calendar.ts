import { DomainError } from './errors';
import { addIsoDays, assertRatePlan, dayOfWeek } from './rates';
import { assertDateRestriction, type DateRestrictionInput, type RestrictionChannel } from './restrictions';

/**
 * Calendar batch editing (spec FR-06-06) — change prices and stay restrictions
 * over a date range with a preview, a before/after comparison and per-target
 * outcomes.
 *
 * The whole point of the feature is that the operator sees *what will change
 * before it changes* and receives an outcome per date and per type, never a
 * blanket "updated". The arithmetic lives here so the preview and the apply
 * run the exact same code: a preview computed from the same snapshot as the
 * apply cannot diverge from it.
 *
 * Declared limits:
 * - a batch spans at most 92 days (a quarter): a runaway range would write
 *   thousands of rows without a review step;
 * - percent changes need a single effective price to grow from, therefore they
 *   are only allowed on a room scope; in a property batch the effective price
 *   differs per room (different plans) so an absolute `set` is required
 *   (BATCH_SCOPE_UNSUPPORTED instead of silently picking one base).
 */

export const MAX_BATCH_DAYS = 92;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Inclusive date range, validated and bounded (FR-06-06). */
export function expandDateRange(from: string, to: string): string[] {
  for (const iso of [from, to]) {
    if (!ISO_DATE.test(iso)) throw new DomainError(`invalid ISO date "${iso}"`, 'INVALID_DATE');
    const d = new Date(`${iso}T00:00:00.000Z`);
    if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso) {
      throw new DomainError(`invalid ISO date "${iso}"`, 'INVALID_DATE');
    }
  }
  if (to < from) throw new DomainError('to must not precede from', 'INVALID_DATE_RANGE');

  const days: string[] = [];
  let cursor = from;
  while (cursor <= to) {
    days.push(cursor);
    if (days.length > MAX_BATCH_DAYS) {
      throw new DomainError(`a batch cannot span more than ${MAX_BATCH_DAYS} days`, 'BATCH_RANGE_TOO_LARGE');
    }
    cursor = addIsoDays(cursor, 1);
  }
  return days;
}

export type PriceOperation =
  | { kind: 'set'; amountMinor: number }
  | { kind: 'percent'; deltaPct: number }
  | { kind: 'remove' };

export type BatchAction = 'create' | 'update' | 'remove' | 'unchanged' | 'skipped';

export interface PriceBatchNight {
  date: string;
  /** Value of the calendar layer at the batch scope before the batch (null = inherit). */
  currentMinor: number | null;
  /** Value after the batch (null = the layer is removed and the plan applies again). */
  proposedMinor: number | null;
  /** Effective price used as the percent base (room scope); null when no base exists. */
  baseMinor: number | null;
  action: BatchAction;
  deltaMinor: number | null;
  reason: string | null;
}

/**
 * Apply one price operation to a single night. `currentMinor` is the value of
 * the calendar layer at the batch scope; `baseMinor` is the effective price
 * (override or plan or room base) used by percent operations.
 */
export function applyPriceOperation(
  input: { currentMinor: number | null; baseMinor: number | null },
  operation: PriceOperation
): number | null {
  if (operation.kind === 'remove') return null;

  if (operation.kind === 'set') {
    const amount = operation.amountMinor;
    if (!Number.isInteger(amount) || amount <= 0) {
      throw new DomainError('batch price must be a positive integer in minor units', 'INVALID_RATE');
    }
    if (amount > 100_000_000) {
      throw new DomainError('batch price is out of the accepted range', 'INVALID_RATE');
    }
    return amount;
  }

  const delta = operation.deltaPct;
  if (!Number.isInteger(delta) || delta < -95 || delta > 500) {
    throw new DomainError('percent change must be an integer between -95 and 500', 'INVALID_RATE');
  }
  if (input.baseMinor === null || input.baseMinor <= 0) {
    throw new DomainError('percent change needs an existing price to grow from', 'INVALID_RATE');
  }
  // Rounding is half-up on a positive amount: the same inputs always produce the
  // same integer, so a preview and an apply cannot disagree by one cent.
  return Math.max(1, Math.round((input.baseMinor * (100 + delta)) / 100));
}

export interface PriceBatchInput {
  dates: readonly string[];
  operation: PriceOperation;
  daysOfWeek?: readonly number[] | null;
  /** Current value of the calendar layer at the batch scope. */
  currentFor: (date: string) => number | null;
  /** Effective price for the night (room scope); null when the scope has none. */
  baseFor: (date: string) => number | null;
}

/** Outcome per night, exactly what the preview shows and the apply writes. */
export function planPriceBatch(input: PriceBatchInput): PriceBatchNight[] {
  const days = input.daysOfWeek && input.daysOfWeek.length > 0 ? input.daysOfWeek : null;

  return input.dates.map((date) => {
    if (days && !days.includes(dayOfWeek(date))) {
      return {
        date,
        currentMinor: input.currentFor(date),
        proposedMinor: input.currentFor(date),
        baseMinor: null,
        action: 'skipped' as const,
        deltaMinor: null,
        reason: 'day_of_week'
      };
    }

    const currentMinor = input.currentFor(date);
    const baseMinor = input.operation.kind === 'percent' ? input.baseFor(date) : null;
    const proposedMinor = applyPriceOperation({ currentMinor, baseMinor }, input.operation);

    let action: BatchAction;
    if (proposedMinor === null) action = currentMinor === null ? 'unchanged' : 'remove';
    else if (currentMinor === null) action = 'create';
    else action = currentMinor === proposedMinor ? 'unchanged' : 'update';

    return {
      date,
      currentMinor,
      proposedMinor,
      baseMinor,
      action,
      deltaMinor: proposedMinor === null || baseMinor === null ? null : proposedMinor - baseMinor,
      reason: null
    };
  });
}

export type RestrictionFields = DateRestrictionInput;

export type RestrictionOperation =
  | { kind: 'set'; channel: RestrictionChannel; fields: Partial<Omit<RestrictionFields, 'channel'>> }
  | { kind: 'remove'; channel: RestrictionChannel };

export const EMPTY_RESTRICTION: Omit<RestrictionFields, 'channel'> = {
  roomId: null,
  stopSell: false,
  minStay: null,
  maxStay: null,
  closedToArrival: false,
  closedToDeparture: false,
  minAdvanceDays: null,
  maxAdvanceDays: null
};

export interface RestrictionBatchNight {
  date: string;
  channel: RestrictionChannel;
  before: RestrictionFields | null;
  after: RestrictionFields | null;
  action: BatchAction;
  reason: string | null;
}

function sameRestriction(a: RestrictionFields, b: RestrictionFields): boolean {
  return (
    a.roomId === b.roomId &&
    a.channel === b.channel &&
    a.stopSell === b.stopSell &&
    a.minStay === b.minStay &&
    a.maxStay === b.maxStay &&
    a.closedToArrival === b.closedToArrival &&
    a.closedToDeparture === b.closedToDeparture &&
    a.minAdvanceDays === b.minAdvanceDays &&
    a.maxAdvanceDays === b.maxAdvanceDays
  );
}

export interface RestrictionBatchInput {
  dates: readonly string[];
  operation: RestrictionOperation;
  roomId: string | null;
  daysOfWeek?: readonly number[] | null;
  /** Existing row for that date + scope + channel, if any. */
  currentFor: (date: string, channel: RestrictionChannel) => RestrictionFields | null;
}

/**
 * Plan the rows a restriction batch writes. `set` merges the patch over the
 * existing row (or over the neutral defaults), so a batch that only sets
 * `minStay` keeps the other flags of the night instead of silently resetting
 * them; `remove` deletes the row and restores plan-level behaviour.
 */
export function planRestrictionBatch(input: RestrictionBatchInput): RestrictionBatchNight[] {
  const days = input.daysOfWeek && input.daysOfWeek.length > 0 ? input.daysOfWeek : null;
  const channel = input.operation.channel;

  return input.dates.map((date) => {
    if (days && !days.includes(dayOfWeek(date))) {
      return {
        date,
        channel,
        before: input.currentFor(date, channel),
        after: input.currentFor(date, channel),
        action: 'skipped' as const,
        reason: 'day_of_week'
      };
    }

    const before = input.currentFor(date, channel);

    if (input.operation.kind === 'remove') {
      return {
        date,
        channel,
        before,
        after: null,
        action: before ? ('remove' as const) : ('unchanged' as const),
        reason: null
      };
    }

    const merged: RestrictionFields = {
      ...EMPTY_RESTRICTION,
      ...(before ?? {}),
      ...input.operation.fields,
      roomId: input.roomId,
      channel
    };
    assertDateRestriction(merged);

    if (before && sameRestriction(before, merged)) {
      return { date, channel, before, after: merged, action: 'unchanged' as const, reason: null };
    }
    return {
      date,
      channel,
      before,
      after: merged,
      action: before ? ('update' as const) : ('create' as const),
      reason: null
    };
  });
}

/** A percent change must be refused on a property batch (see module comment). */
export function assertBatchScope(operation: PriceOperation, roomId: string | null): void {
  if (operation.kind === 'percent' && roomId === null) {
    throw new DomainError(
      'a percent change needs a single room: on a property scope choose an absolute price',
      'BATCH_SCOPE_UNSUPPORTED'
    );
  }
}

/**
 * A `set` on a property scope writes one row per night that applies to every
 * room; the amount still has to be a valid nightly price.
 */
export function assertBatchPrice(operation: PriceOperation): void {
  if (operation.kind === 'set') {
    assertRatePlan({
      amountMinor: operation.amountMinor,
      validFrom: '2000-01-01',
      validTo: '2000-01-01'
    });
  }
}
