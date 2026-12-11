import { DomainError } from './errors';

/**
 * Rate management (spec §4.06, FR-06-01/02/05) — deterministic pricing.
 *
 * Rules are pure and versionless for now: a plan is a row with a validity
 * window, an optional day-of-week filter, an optional room scope (null = whole
 * property) and an explicit precedence. Overlaps are allowed but never silent:
 * two equally specific plans with the same priority make the calculation
 * AMBIGUOUS and the quote is refused (FR-06-05), because the product must not
 * publish a price it cannot explain.
 */

export const MAX_NIGHTS = 365;

export interface RatePlan {
  id: string;
  roomId: string | null;
  amountMinor: number; // integer minor units (cents) — never floats (spec §5)
  priority: number;
  daysOfWeek: readonly number[] | null; // 0 = Sunday … 6 = Saturday; null = every day
  validFrom: string; // YYYY-MM-DD, inclusive
  validTo: string; // YYYY-MM-DD, inclusive
  minRateMinor: number | null;
  maxRateMinor: number | null;
}

export interface QuoteNight {
  date: string;
  amountMinor: number;
  planId: string | null; // null = no plan applied (calendar override or base rate)
  // Which layer produced the amount. A calendar override (FR-06-06) is an
  // explicit per-night price and always wins over plans, so the quote can
  // explain itself night by night.
  source: 'base' | 'plan' | 'calendar';
  calendarScope: 'room' | 'property' | null;
}

/**
 * Explicit per-night price (FR-06-06). `roomId` null = whole property. It is a
 * calendar layer, not a plan: one row per date and scope, edited in batch.
 */
export interface CalendarRate {
  id: string;
  roomId: string | null;
  stayDate: string;
  amountMinor: number;
}

export interface Quote {
  nights: QuoteNight[];
  totalMinor: number;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function utcDate(iso: string): Date {
  if (!ISO_DATE.test(iso)) throw new DomainError(`invalid ISO date "${iso}"`, 'INVALID_DATE');
  const d = new Date(`${iso}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso) {
    throw new DomainError(`invalid ISO date "${iso}"`, 'INVALID_DATE');
  }
  return d;
}

export function addIsoDays(iso: string, days: number): string {
  const d = utcDate(iso);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function dayOfWeek(iso: string): number {
  return utcDate(iso).getUTCDay(); // 0 = Sunday
}

/** Every occupied night in [checkIn, checkOut): the check-out day is not a night. */
export function stayNights(checkIn: string, checkOut: string): string[] {
  const start = utcDate(checkIn);
  const end = utcDate(checkOut);
  const nights = Math.round((end.getTime() - start.getTime()) / 86_400_000);
  if (nights <= 0) throw new DomainError('checkOut must be after checkIn', 'INVALID_STAY_RANGE');
  if (nights > MAX_NIGHTS) {
    throw new DomainError(`stay longer than ${MAX_NIGHTS} nights`, 'INVALID_STAY_RANGE');
  }
  return Array.from({ length: nights }, (_, i) => addIsoDays(checkIn, i));
}

export function assertRatePlan(plan: {
  amountMinor: number;
  minRateMinor?: number | null;
  maxRateMinor?: number | null;
  daysOfWeek?: readonly number[] | null;
  validFrom: string;
  validTo: string;
}): void {
  if (!Number.isInteger(plan.amountMinor) || plan.amountMinor <= 0) {
    throw new DomainError('rate amount must be a positive integer in minor units', 'INVALID_RATE');
  }
  const min = plan.minRateMinor ?? null;
  const max = plan.maxRateMinor ?? null;
  if (min !== null && (!Number.isInteger(min) || min <= 0)) {
    throw new DomainError('minimum rate must be a positive integer in minor units', 'INVALID_RATE');
  }
  if (max !== null && (!Number.isInteger(max) || max <= 0)) {
    throw new DomainError('maximum rate must be a positive integer in minor units', 'INVALID_RATE');
  }
  if (min !== null && max !== null && max < min) {
    throw new DomainError('maximum rate cannot be below the minimum rate', 'INVALID_RATE');
  }
  const from = utcDate(plan.validFrom);
  const to = utcDate(plan.validTo);
  if (to.getTime() < from.getTime()) {
    throw new DomainError('validTo cannot precede validFrom', 'INVALID_RATE_PERIOD');
  }
  for (const day of plan.daysOfWeek ?? []) {
    if (!Number.isInteger(day) || day < 0 || day > 6) {
      throw new DomainError('daysOfWeek entries must be integers 0 (Sunday) .. 6 (Saturday)', 'INVALID_RATE');
    }
  }
}

function applies(plan: RatePlan, roomId: string, iso: string): boolean {
  if (iso < plan.validFrom || iso > plan.validTo) return false;
  if (plan.roomId !== null && plan.roomId !== roomId) return false;
  if (plan.daysOfWeek && plan.daysOfWeek.length > 0 && !plan.daysOfWeek.includes(dayOfWeek(iso))) return false;
  return true;
}

/**
 * Pick the plan for one night: room-specific beats property-wide; within the
 * same specificity the highest priority wins; a tie is an unresolved conflict.
 */
export function selectPlan(plans: readonly RatePlan[], roomId: string, iso: string): RatePlan | null {
  const candidates = plans.filter((p) => applies(p, roomId, iso));
  if (candidates.length === 0) return null;

  const score = (p: RatePlan): number => (p.roomId === null ? 0 : 1);
  const bestSpecificity = Math.max(...candidates.map(score));
  const mostSpecific = candidates.filter((p) => score(p) === bestSpecificity);
  const bestPriority = Math.max(...mostSpecific.map((p) => p.priority));
  const winners = mostSpecific.filter((p) => p.priority === bestPriority);

  if (winners.length > 1) {
    const ids = winners.map((p) => p.id).sort().join(', ');
    throw new DomainError(
      `ambiguous rate plans for ${iso} (same scope and priority): ${ids}`,
      'RATE_PLAN_AMBIGUOUS'
    );
  }
  return winners[0] ?? null;
}

function clamp(amount: number, plan: RatePlan): number {
  let value = amount;
  if (plan.minRateMinor !== null && value < plan.minRateMinor) value = plan.minRateMinor;
  if (plan.maxRateMinor !== null && value > plan.maxRateMinor) value = plan.maxRateMinor;
  return value;
}

/**
 * Calendar layer for one night: a room-scoped override beats a property-scoped
 * one, mirroring the plan precedence (room-specific beats property-wide).
 */
export function selectCalendarRate(
  rates: readonly CalendarRate[],
  roomId: string,
  iso: string
): CalendarRate | null {
  const forDate = rates.filter((r) => r.stayDate === iso);
  const roomRate = forDate.find((r) => r.roomId === roomId);
  if (roomRate) return roomRate;
  return forDate.find((r) => r.roomId === null) ?? null;
}

/**
 * Quote a stay night by night. The same inputs always produce the same output
 * (FR-06-01); a night with no matching plan falls back to the room base rate,
 * explicitly marked with planId = null.
 */
export function quoteStay(
  plans: readonly RatePlan[],
  input: {
    roomId: string;
    checkIn: string;
    checkOut: string;
    baseRateMinor: number;
    calendarRates?: readonly CalendarRate[];
  }
): Quote {
  assertRatePlan({
    amountMinor: input.baseRateMinor,
    validFrom: input.checkIn,
    validTo: input.checkIn
  });

  const overrides = input.calendarRates ?? [];
  const nights = stayNights(input.checkIn, input.checkOut).map((date) => {
    const override = selectCalendarRate(overrides, input.roomId, date);
    if (override) {
      return {
        date,
        amountMinor: override.amountMinor,
        planId: null,
        source: 'calendar' as const,
        calendarScope: override.roomId === null ? ('property' as const) : ('room' as const)
      };
    }
    const plan = selectPlan(plans, input.roomId, date);
    if (!plan) {
      return { date, amountMinor: input.baseRateMinor, planId: null, source: 'base' as const, calendarScope: null };
    }
    return {
      date,
      amountMinor: clamp(plan.amountMinor, plan),
      planId: plan.id,
      source: 'plan' as const,
      calendarScope: null
    };
  });

  return { nights, totalMinor: nights.reduce((sum, n) => sum + n.amountMinor, 0) };
}
