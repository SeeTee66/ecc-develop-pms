import { describe, expect, it } from 'vitest';

import { applyRateAdjustments, assertRateAdjustment, type RateAdjustment } from '../src/adjustments';
import { DomainError } from '../src/errors';
import type { QuoteNight } from '../src/rates';

const ROOM = '11111111-1111-1111-1111-111111111111';
const OTHER = '22222222-2222-2222-2222-222222222222';

function night(date: string, amountMinor: number): QuoteNight {
  return { date, amountMinor, planId: null, source: 'base', calendarScope: null };
}

function rule(overrides: Partial<RateAdjustment> = {}): RateAdjustment {
  return {
    id: 'adj-1',
    name: 'Supplemento terzo letto',
    kind: 'occupancy_supplement',
    roomId: null,
    validFrom: '2026-05-01',
    validTo: '2026-05-31',
    daysOfWeek: null,
    minNights: null,
    percent: null,
    amountMinor: null,
    includedOccupancy: 2,
    extraPersonMinor: 3000,
    maxOccupancy: 4,
    priority: 0,
    ...overrides
  };
}

const NIGHTS = [night('2026-05-10', 10000), night('2026-05-11', 10000), night('2026-05-12', 10000)];

describe('applyRateAdjustments', () => {
  it('adds an occupancy supplement for each extra person and night', () => {
    const result = applyRateAdjustments(NIGHTS, { roomId: ROOM, occupancy: 3 }, [rule()]);
    expect(result.lines).toHaveLength(1);
    expect(result.lines[0].amountMinor).toBe(9000); // 1 extra x 30 EUR x 3 nights
    expect(result.lines[0].nights).toBe(3);
    expect(result.totalMinor).toBe(39000);
    expect(result.lines[0].amountMinor + 30000).toBe(result.totalMinor);
  });

  it('does not charge when occupancy is within the included people', () => {
    const result = applyRateAdjustments(NIGHTS, { roomId: ROOM, occupancy: 2 }, [rule()]);
    expect(result.lines).toEqual([]);
    expect(result.totalMinor).toBe(30000);
  });

  it('caps the chargeable extra people at maxOccupancy', () => {
    const result = applyRateAdjustments(NIGHTS, { roomId: ROOM, occupancy: 6 }, [rule({ maxOccupancy: 4 })]);
    expect(result.lines[0].amountMinor).toBe(18000); // 2 chargeable x 30 EUR x 3
  });

  it('applies a percentage discount to the eligible nights only', () => {
    const discount = rule({ id: 'adj-2', name: 'Promo maggio', kind: 'discount', includedOccupancy: null, extraPersonMinor: null, maxOccupancy: null, percent: 10, validFrom: '2026-05-11', validTo: '2026-05-11' });
    const result = applyRateAdjustments(NIGHTS, { roomId: ROOM, occupancy: 1 }, [discount]);
    expect(result.lines[0].amountMinor).toBe(-1000);
    expect(result.totalMinor).toBe(29000);
  });

  it('applies a fixed discount per eligible night', () => {
    const discount = rule({ id: 'adj-3', kind: 'discount', includedOccupancy: null, extraPersonMinor: null, maxOccupancy: null, percent: null, amountMinor: 1500 });
    const result = applyRateAdjustments(NIGHTS, { roomId: ROOM, occupancy: 1 }, [discount]);
    expect(result.lines[0].amountMinor).toBe(-4500);
    expect(result.totalMinor).toBe(25500);
  });

  it('honours minNights as an explicit condition', () => {
    const discount = rule({ id: 'adj-4', kind: 'discount', includedOccupancy: null, extraPersonMinor: null, maxOccupancy: null, percent: 10, minNights: 4 });
    expect(applyRateAdjustments(NIGHTS, { roomId: ROOM, occupancy: 1 }, [discount]).lines).toEqual([]);
  });

  it('ignores rules for another room and rules outside the date window', () => {
    const otherRoom = rule({ id: 'adj-5', roomId: OTHER });
    const outOfRange = rule({ id: 'adj-6', validFrom: '2026-06-01', validTo: '2026-06-30' });
    const result = applyRateAdjustments(NIGHTS, { roomId: ROOM, occupancy: 3 }, [otherRoom, outOfRange]);
    expect(result.lines).toEqual([]);
  });

  it('combines supplements and discounts so the total always equals the detail', () => {
    const supplement = rule();
    const discount = rule({ id: 'adj-8', kind: 'discount', includedOccupancy: null, extraPersonMinor: null, maxOccupancy: null, percent: 10 });
    const result = applyRateAdjustments(NIGHTS, { roomId: ROOM, occupancy: 3 }, [supplement, discount]);
    const detail = 30000 + result.lines.reduce((sum, l) => sum + l.amountMinor, 0);
    expect(result.totalMinor).toBe(detail);
    expect(result.lines.map((l) => l.kind)).toEqual(['occupancy_supplement', 'discount']);
  });

  it('refuses a rule set that would make the total negative', () => {
    const discount = rule({ id: 'adj-9', kind: 'discount', includedOccupancy: null, extraPersonMinor: null, maxOccupancy: null, amountMinor: 20000, percent: null });
    expect(() => applyRateAdjustments(NIGHTS, { roomId: ROOM, occupancy: 1 }, [discount])).toThrow(DomainError);
    try {
      applyRateAdjustments(NIGHTS, { roomId: ROOM, occupancy: 1 }, [discount]);
    } catch (error) {
      expect((error as DomainError).code).toBe('ADJUSTMENT_EXCEEDS_SUBTOTAL');
    }
  });

  it('rejects a non-positive occupancy', () => {
    expect(() => applyRateAdjustments(NIGHTS, { roomId: ROOM, occupancy: 0 }, [rule()])).toThrow(DomainError);
  });
});

describe('assertRateAdjustment', () => {
  it('accepts a well-formed occupancy supplement and discount', () => {
    expect(() => assertRateAdjustment(rule())).not.toThrow();
    expect(() => assertRateAdjustment(rule({ kind: 'discount', percent: 15, includedOccupancy: null, extraPersonMinor: null, maxOccupancy: null }))).not.toThrow();
  });

  it('rejects a discount with both percent and amount', () => {
    expect(() => assertRateAdjustment(rule({ kind: 'discount', percent: 10, amountMinor: 500, includedOccupancy: null, extraPersonMinor: null, maxOccupancy: null }))).toThrow(DomainError);
  });

  it('rejects an inverted period and an invalid percent', () => {
    expect(() => assertRateAdjustment(rule({ validFrom: '2026-05-10', validTo: '2026-05-01' }))).toThrow(DomainError);
    expect(() => assertRateAdjustment(rule({ kind: 'discount', percent: 0, includedOccupancy: null, extraPersonMinor: null, maxOccupancy: null }))).toThrow(DomainError);
  });
});
