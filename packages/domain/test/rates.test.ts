import { describe, expect, it } from 'vitest';

import { DomainError } from '../src/errors';
import {
  MAX_NIGHTS,
  addIsoDays,
  assertRatePlan,
  dayOfWeek,
  stayNights,
  quoteStay,
  selectPlan,
  type RatePlan
} from '../src/rates';

const ROOM = '11111111-1111-1111-1111-111111111111';
const OTHER_ROOM = '22222222-2222-2222-2222-222222222222';

function plan(overrides: Partial<RatePlan> = {}): RatePlan {
  return {
    id: 'plan-1',
    roomId: null,
    amountMinor: 10000,
    priority: 0,
    daysOfWeek: null,
    validFrom: '2026-01-01',
    validTo: '2026-12-31',
    minRateMinor: null,
    maxRateMinor: null,
    ...overrides
  };
}

describe('nightsBetween', () => {
  it('lists every occupied night, excluding the check-out day', () => {
    expect(stayNights('2026-03-01', '2026-03-04')).toEqual(['2026-03-01', '2026-03-02', '2026-03-03']);
  });

  it('rejects inverted or empty ranges', () => {
    expect(() => stayNights('2026-03-04', '2026-03-01')).toThrow(DomainError);
    expect(() => stayNights('2026-03-01', '2026-03-01')).toThrow(DomainError);
  });

  it(`rejects stays longer than ${MAX_NIGHTS} nights`, () => {
    expect(() => stayNights('2026-01-01', addIsoDays('2026-01-01', MAX_NIGHTS + 1))).toThrow(DomainError);
  });

  it('rejects impossible calendar dates', () => {
    expect(() => stayNights('2026-02-30', '2026-03-02')).toThrow(DomainError);
  });
});

describe('assertRatePlan', () => {
  it('accepts a valid plan and rejects invalid prices/periods', () => {
    expect(() => assertRatePlan({ amountMinor: 1000, validFrom: '2026-01-01', validTo: '2026-01-31' })).not.toThrow();

    expect(() => assertRatePlan({ amountMinor: 0, validFrom: '2026-01-01', validTo: '2026-01-02' })).toThrow(DomainError);
    expect(() => assertRatePlan({ amountMinor: 10.5, validFrom: '2026-01-01', validTo: '2026-01-02' })).toThrow(DomainError);
    expect(() => assertRatePlan({ amountMinor: 1000, validFrom: '2026-02-01', validTo: '2026-01-01' })).toThrow(DomainError);
    expect(() =>
      assertRatePlan({ amountMinor: 1000, minRateMinor: 2000, maxRateMinor: 1500, validFrom: '2026-01-01', validTo: '2026-01-02' })
    ).toThrow(DomainError);
    expect(() =>
      assertRatePlan({ amountMinor: 1000, daysOfWeek: [7], validFrom: '2026-01-01', validTo: '2026-01-02' })
    ).toThrow(DomainError);
  });
});

describe('selectPlan', () => {
  it('returns null when nothing applies (caller falls back to the base rate)', () => {
    expect(selectPlan([plan({ validFrom: '2027-01-01', validTo: '2027-12-31' })], ROOM, '2026-05-01')).toBeNull();
    expect(selectPlan([plan({ roomId: OTHER_ROOM })], ROOM, '2026-05-01')).toBeNull();
  });

  it('prefers the room-specific plan over the property-wide plan', () => {
    const property = plan({ id: 'property', amountMinor: 9000 });
    const specific = plan({ id: 'specific', roomId: ROOM, amountMinor: 12000 });
    expect(selectPlan([property, specific], ROOM, '2026-05-01')?.id).toBe('specific');
  });

  it('uses priority only within the same specificity', () => {
    const low = plan({ id: 'low', priority: 1, amountMinor: 10000 });
    const high = plan({ id: 'high', priority: 5, amountMinor: 15000 });
    expect(selectPlan([low, high], ROOM, '2026-05-01')?.id).toBe('high');

    // A low-priority room plan still beats a high-priority property plan.
    const propertyHigh = plan({ id: 'property-high', priority: 99, amountMinor: 20000 });
    const roomLow = plan({ id: 'room-low', roomId: ROOM, priority: 0, amountMinor: 8000 });
    expect(selectPlan([propertyHigh, roomLow], ROOM, '2026-05-01')?.id).toBe('room-low');
  });

  it('refuses an unresolved conflict instead of picking one silently', () => {
    const a = plan({ id: 'a' });
    const b = plan({ id: 'b' });
    try {
      selectPlan([a, b], ROOM, '2026-05-01');
      throw new Error('expected the quote to fail');
    } catch (error) {
      expect(error).toBeInstanceOf(DomainError);
      expect((error as DomainError).code).toBe('RATE_PLAN_AMBIGUOUS');
      expect((error as DomainError).message).toContain('a, b'); // deterministic, sorted ids
    }
  });

  it('filters by day of week', () => {
    const weekendOnly = plan({ daysOfWeek: [0, 6] });
    const saturday = '2026-05-02'; // Saturday
    const monday = '2026-05-04';
    expect(dayOfWeek(saturday)).toBe(6);
    expect(selectPlan([weekendOnly], ROOM, saturday)).not.toBeNull();
    expect(selectPlan([weekendOnly], ROOM, monday)).toBeNull();
  });
});

describe('quoteStay', () => {
  it('is deterministic: same inputs, same output', () => {
    const plans = [plan({ id: 'p', amountMinor: 11000 })];
    const first = quoteStay(plans, { roomId: ROOM, checkIn: '2026-05-01', checkOut: '2026-05-04', baseRateMinor: 9000 });
    const second = quoteStay(plans, { roomId: ROOM, checkIn: '2026-05-01', checkOut: '2026-05-04', baseRateMinor: 9000 });
    expect(second).toEqual(first);
  });

  it('quotes night by night with the matching plan and falls back to the base rate', () => {
    const plans = [plan({ id: 'may', amountMinor: 12000, validFrom: '2026-05-02', validTo: '2026-05-31' })];
    const quote = quoteStay(plans, { roomId: ROOM, checkIn: '2026-05-01', checkOut: '2026-05-04', baseRateMinor: 10000 });

    expect(quote.nights).toEqual([
      { date: '2026-05-01', amountMinor: 10000, planId: null, source: 'base', calendarScope: null },
      { date: '2026-05-02', amountMinor: 12000, planId: 'may', source: 'plan', calendarScope: null },
      { date: '2026-05-03', amountMinor: 12000, planId: 'may', source: 'plan', calendarScope: null }
    ]);
    expect(quote.totalMinor).toBe(34000);
  });

  it('clamps the plan amount into the configured min/max', () => {
    const plans = [plan({ id: 'bounded', amountMinor: 5000, minRateMinor: 9000, maxRateMinor: 11000 })];
    const quote = quoteStay(plans, { roomId: ROOM, checkIn: '2026-05-01', checkOut: '2026-05-02', baseRateMinor: 10000 });
    expect(quote.nights[0]?.amountMinor).toBe(9000);

    const high = [plan({ id: 'bounded', amountMinor: 50000, minRateMinor: 9000, maxRateMinor: 11000 })];
    const clamped = quoteStay(high, { roomId: ROOM, checkIn: '2026-05-01', checkOut: '2026-05-02', baseRateMinor: 10000 });
    expect(clamped.nights[0]?.amountMinor).toBe(11000);
  });
});
