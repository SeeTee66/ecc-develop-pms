import { DomainError } from './errors';
import { dayOfWeek } from './rates';
import type { QuoteNight } from './rates';

/**
 * Non-fiscal price adjustments (FR-06-04): occupancy supplements, discounts and
 * promotions with explicit conditions.
 *
 * Every adjustment is a line with its own amount, and the exposed total is the
 * sum of the nightly subtotal and the lines (FR-06-04 acceptance criterion).
 * A rule set that would make the total negative is refused, not clamped.
 * Taxes and statutory rates are out of scope until B.6 validates them.
 */

export type AdjustmentKind = 'occupancy_supplement' | 'discount';

export interface RateAdjustment {
  id: string;
  name: string;
  kind: AdjustmentKind;
  roomId: string | null; // null = whole property
  validFrom: string; // YYYY-MM-DD, inclusive
  validTo: string; // YYYY-MM-DD, inclusive
  daysOfWeek: readonly number[] | null; // 0 = Sunday ... 6 = Saturday; null = every day
  minNights: number | null; // applies only to stays of at least N nights
  percent: number | null; // discount: percentage of the eligible subtotal
  amountMinor: number | null; // discount: fixed amount per eligible night
  includedOccupancy: number | null; // occupancy supplement: people already in the rate
  extraPersonMinor: number | null; // occupancy supplement: price per extra person/night
  maxOccupancy: number | null; // occupancy supplement: cap on chargeable people
  priority: number;
}

export interface QuoteAdjustmentLine {
  adjustmentId: string;
  name: string;
  kind: AdjustmentKind;
  nights: number; // eligible nights in this stay
  perNightMinor: number; // signed impact per eligible night (0 for a percentage line)
  percent: number | null;
  amountMinor: number; // signed total: positive = supplement, negative = discount
  detail: string; // why the line was applied, human readable
}

export interface AdjustmentResult {
  lines: QuoteAdjustmentLine[];
  adjustmentsTotalMinor: number;
  totalMinor: number; // subtotal + lines, never negative
}

const ISO_DATE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;

/** Validate the shape of a rule at creation time. */
export function assertRateAdjustment(rule: RateAdjustment): void {
  if (!rule.name.trim()) throw new DomainError('adjustment name is mandatory', 'INVALID_ADJUSTMENT');
  if (!ISO_DATE.test(rule.validFrom) || !ISO_DATE.test(rule.validTo)) {
    throw new DomainError('adjustment dates must be YYYY-MM-DD', 'INVALID_ADJUSTMENT_PERIOD');
  }
  if (rule.validTo < rule.validFrom) {
    throw new DomainError('validTo cannot precede validFrom', 'INVALID_ADJUSTMENT_PERIOD');
  }
  if (rule.minNights !== null && (!Number.isInteger(rule.minNights) || rule.minNights < 1)) {
    throw new DomainError('minNights must be a positive integer', 'INVALID_ADJUSTMENT');
  }
  for (const day of rule.daysOfWeek ?? []) {
    if (!Number.isInteger(day) || day < 0 || day > 6) {
      throw new DomainError('daysOfWeek entries must be integers 0 (Sunday) .. 6 (Saturday)', 'INVALID_ADJUSTMENT');
    }
  }

  if (rule.kind === 'occupancy_supplement') {
    if (rule.includedOccupancy === null || !Number.isInteger(rule.includedOccupancy) || rule.includedOccupancy < 0) {
      throw new DomainError('includedOccupancy is mandatory for an occupancy supplement', 'INVALID_ADJUSTMENT');
    }
    if (rule.extraPersonMinor === null || !Number.isInteger(rule.extraPersonMinor) || rule.extraPersonMinor <= 0) {
      throw new DomainError('extraPerson amount must be a positive integer in minor units', 'INVALID_ADJUSTMENT');
    }
    if (rule.maxOccupancy !== null && (!Number.isInteger(rule.maxOccupancy) || rule.maxOccupancy < rule.includedOccupancy)) {
      throw new DomainError('maxOccupancy cannot be below the included occupancy', 'INVALID_ADJUSTMENT');
    }
    if (rule.percent !== null || rule.amountMinor !== null) {
      throw new DomainError('an occupancy supplement cannot carry a discount amount', 'INVALID_ADJUSTMENT');
    }
    return;
  }

  const percent = rule.percent;
  const fixed = rule.amountMinor;
  const hasPercent = percent !== null;
  const hasAmount = fixed !== null;
  if (hasPercent === hasAmount) {
    throw new DomainError('a discount takes exactly one of percent or fixed amount', 'INVALID_ADJUSTMENT');
  }
  if (hasPercent && (!Number.isInteger(percent) || percent < 1 || percent > 100)) {
    throw new DomainError('discount percent must be an integer 1..100', 'INVALID_ADJUSTMENT');
  }
  if (hasAmount && (!Number.isInteger(fixed) || fixed <= 0)) {
    throw new DomainError('discount amount must be a positive integer in minor units', 'INVALID_ADJUSTMENT');
  }
}

function eligibleNights(rule: RateAdjustment, nights: readonly QuoteNight[]): QuoteNight[] {
  return nights.filter((night) => {
    if (night.date < rule.validFrom || night.date > rule.validTo) return false;
    if (rule.daysOfWeek && rule.daysOfWeek.length > 0 && !rule.daysOfWeek.includes(dayOfWeek(night.date))) {
      return false;
    }
    return true;
  });
}

/**
 * Apply every active rule to a base quote. Percentage discounts use the nightly
 * subtotal only (not the supplements), so a promo never discounts a service fee.
 */
export function applyRateAdjustments(
  nights: readonly QuoteNight[],
  input: { roomId: string; occupancy: number },
  rules: readonly RateAdjustment[]
): AdjustmentResult {
  if (!Number.isInteger(input.occupancy) || input.occupancy < 1) {
    throw new DomainError('occupancy must be a positive integer', 'INVALID_OCCUPANCY');
  }

  const subtotalMinor = nights.reduce((sum, n) => sum + n.amountMinor, 0);
  const applicable = rules
    .filter((rule) => rule.roomId === null || rule.roomId === input.roomId)
    .filter((rule) => rule.minNights === null || nights.length >= rule.minNights)
    .sort((a, b) => b.priority - a.priority || a.id.localeCompare(b.id));

  const lines: QuoteAdjustmentLine[] = [];
  let running = subtotalMinor;

  for (const rule of applicable.filter((r) => r.kind === 'occupancy_supplement')) {
    const eligible = eligibleNights(rule, nights);
    if (eligible.length === 0) continue;
    const included = rule.includedOccupancy as number;
    const extraPeople = Math.max(0, input.occupancy - included);
    if (extraPeople === 0) continue;
    const capped = rule.maxOccupancy === null ? extraPeople : Math.min(extraPeople, Math.max(0, rule.maxOccupancy - included));
    if (capped === 0) continue;
    const perNight = capped * (rule.extraPersonMinor as number);
    const amount = perNight * eligible.length;
    running += amount;
    lines.push({
      adjustmentId: rule.id,
      name: rule.name,
      kind: rule.kind,
      nights: eligible.length,
      perNightMinor: perNight,
      percent: null,
      amountMinor: amount,
      detail: String(capped) + ' persona/e oltre le ' + String(included) + ' incluse x ' + String((rule.extraPersonMinor as number) / 100) + ' EUR per ' + String(eligible.length) + ' notte/i'
    });
  }

  for (const rule of applicable.filter((r) => r.kind === 'discount')) {
    const eligible = eligibleNights(rule, nights);
    if (eligible.length === 0) continue;
    const eligibleSubtotal = eligible.reduce((sum, n) => sum + n.amountMinor, 0);
    let amount: number;
    let perNight: number;
    let percent: number | null = null;
    if (rule.percent !== null) {
      percent = rule.percent;
      amount = -Math.round((eligibleSubtotal * rule.percent) / 100);
      perNight = eligible.length > 0 ? Math.trunc(amount / eligible.length) : 0;
    } else {
      amount = -(rule.amountMinor as number) * eligible.length;
      perNight = -(rule.amountMinor as number);
    }
    if (amount === 0) continue;
    running += amount;
    lines.push({
      adjustmentId: rule.id,
      name: rule.name,
      kind: rule.kind,
      nights: eligible.length,
      perNightMinor: perNight,
      percent,
      amountMinor: amount,
      detail:
        percent !== null
          ? 'sconto ' + String(percent) + '% su ' + String(eligible.length) + ' notte/i (' + String(eligibleSubtotal / 100) + ' EUR)'
          : 'sconto ' + String((rule.amountMinor as number) / 100) + ' EUR per ' + String(eligible.length) + ' notte/i'
    });
  }

  if (running < 0) {
    throw new DomainError('the applicable adjustments exceed the stay subtotal; the quote would be negative', 'ADJUSTMENT_EXCEEDS_SUBTOTAL');
  }

  return { lines, adjustmentsTotalMinor: running - subtotalMinor, totalMinor: running };
}
