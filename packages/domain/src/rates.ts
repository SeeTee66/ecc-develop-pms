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

export type DerivationKind = "fixed" | "percent";
export type RoundingMode = "none" | "up" | "down" | "nearest";

export const DERIVATION_KINDS: readonly DerivationKind[] = ["fixed", "percent"];
export const ROUNDING_MODES: readonly RoundingMode[] = ["none", "up", "down", "nearest"];
export const MAX_DERIVATION_DEPTH = 8;

export interface RatePlan {
  id: string;
  roomId: string | null;
  amountMinor: number | null; // flat amount in minor units; null when derived (FR-06-02)
  priority: number;
  daysOfWeek: readonly number[] | null; // 0 = Sunday … 6 = Saturday; null = every day
  validFrom: string; // YYYY-MM-DD, inclusive
  validTo: string; // YYYY-MM-DD, inclusive
  minRateMinor: number | null;
  maxRateMinor: number | null;
  basePlanId?: string | null;
  derivationKind?: DerivationKind | null;
  derivationValue?: number | null; // minor units when fixed, signed integer percent when percent
  rounding?: RoundingMode;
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

function assertDerivation(plan: { id?: string; basePlanId?: string | null; derivationKind?: DerivationKind | null; derivationValue?: number | null; rounding?: RoundingMode }): void {
  if (!plan.derivationKind || !DERIVATION_KINDS.includes(plan.derivationKind)) {
    throw new DomainError("derived plan requires derivation kind fixed|percent", "INVALID_RATE");
  }
  if (plan.id !== undefined && plan.basePlanId === plan.id) {
    throw new DomainError("a rate plan cannot derive from itself", "RATE_DERIVATION_CYCLE");
  }
  const value = plan.derivationValue;
  if (value === null || value === undefined || !Number.isInteger(value)) {
    throw new DomainError("derivation value must be an integer", "INVALID_RATE");
  }
  if (plan.derivationKind === "fixed" && value === 0) {
    throw new DomainError("fixed derivation must be non-zero", "INVALID_RATE");
  }
  if (plan.derivationKind === "percent" && (value < -100 || value > 500)) {
    throw new DomainError("percentage derivation must be between -100 and 500", "INVALID_RATE");
  }
  const rounding = plan.rounding ?? "none";
  if (!ROUNDING_MODES.includes(rounding)) {
    throw new DomainError("rounding must be none|up|down|nearest", "INVALID_RATE");
  }
}

export function assertRatePlan(plan: {
  id?: string;
  amountMinor?: number | null;
  basePlanId?: string | null;
  derivationKind?: DerivationKind | null;
  derivationValue?: number | null;
  rounding?: RoundingMode;
  minRateMinor?: number | null;
  maxRateMinor?: number | null;
  daysOfWeek?: readonly number[] | null;
  validFrom: string;
  validTo: string;
}): void {
  const derived = plan.basePlanId !== null && plan.basePlanId !== undefined;
  if (derived) {
    if (plan.amountMinor !== null && plan.amountMinor !== undefined) {
      throw new DomainError("a derived plan must not carry its own amount", "INVALID_RATE");
    }
    assertDerivation(plan);
  } else if (plan.amountMinor === null || plan.amountMinor === undefined || !Number.isInteger(plan.amountMinor) || plan.amountMinor <= 0) {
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

function clamp(amount: number, plan: Pick<RatePlan, "minRateMinor" | "maxRateMinor">): number {
  let value = amount;
  if (plan.minRateMinor !== null && value < plan.minRateMinor) value = plan.minRateMinor;
  if (plan.maxRateMinor !== null && value > plan.maxRateMinor) value = plan.maxRateMinor;
  return value;
}

/**
 * Calendar layer for one night: a room-scoped override beats a property-scoped
 * one, mirroring the plan precedence (room-specific beats property-wide).
 */
function roundHalfAway(value: number): number {
  const sign = Math.sign(value) || 1;
  return sign * Math.floor(Math.abs(value) + 0.5);
}

function applyRounding(value: number, mode: RoundingMode): number {
  switch (mode) {
    case "up":
      return Math.ceil(value);
    case "down":
      return Math.floor(value);
    case "nearest":
      return roundHalfAway(value);
    default:
      return roundHalfAway(value);
  }
}

/**
 * Resolve a plan amount (FR-06-02). A flat plan returns its own amount clamped
 * to its bounds. A derived plan resolves its base first (fixed difference in
 * minor units, or a signed percentage rounded half-up), applies its rounding
 * mode, then clamps to its own min/max. Cycles, unknown bases and non-positive
 * results are configuration errors: the quote refuses what it cannot explain
 * (FR-06-05) instead of publishing a silent price.
 */
export function resolvePlanAmount(
  plan: RatePlan,
  byId: ReadonlyMap<string, RatePlan>,
  seen: ReadonlySet<string> = new Set<string>(),
  depth = 0
): number {
  if (!plan.basePlanId) {
    const flat = plan.amountMinor;
    if (flat === null || flat === undefined || !Number.isInteger(flat) || flat <= 0) {
      throw new DomainError("rate plan " + plan.id + " has no resolvable amount", "INVALID_RATE");
    }
    return clamp(flat, plan);
  }
  if (seen.has(plan.id)) {
    throw new DomainError("rate derivation cycle at plan " + plan.id, "RATE_DERIVATION_CYCLE");
  }
  if (depth > MAX_DERIVATION_DEPTH) {
    throw new DomainError("rate derivation chain deeper than " + MAX_DERIVATION_DEPTH, "RATE_DERIVATION_CYCLE");
  }
  const base = byId.get(plan.basePlanId);
  if (!base) {
    throw new DomainError("derived plan " + plan.id + " references missing base " + plan.basePlanId, "RATE_DERIVATION_MISSING");
  }
  const baseAmount = resolvePlanAmount(base, byId, new Set<string>([...seen, plan.id]), depth + 1);
  const value = plan.derivationValue ?? 0;
  let amount: number;
  if (plan.derivationKind === "percent") {
    amount = baseAmount + (baseAmount * value) / 100;
  } else if (plan.derivationKind === "fixed") {
    amount = baseAmount + value;
  } else {
    throw new DomainError("derived plan " + plan.id + " has no derivation kind", "INVALID_RATE");
  }
  amount = applyRounding(amount, plan.rounding ?? "none");
  if (!Number.isInteger(amount) || amount <= 0) {
    throw new DomainError("derivation of plan " + plan.id + " produces a non-positive amount", "INVALID_RATE");
  }
  return clamp(amount, plan);
}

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
  const byId = new Map(plans.map((p) => [p.id, p]));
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
      amountMinor: resolvePlanAmount(plan, byId),
      planId: plan.id,
      source: 'plan' as const,
      calendarScope: null
    };
  });

  return { nights, totalMinor: nights.reduce((sum, n) => sum + n.amountMinor, 0) };
}
