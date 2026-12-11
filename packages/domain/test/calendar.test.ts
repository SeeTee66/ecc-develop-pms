import { describe, expect, it } from 'vitest';

import {
  EMPTY_RESTRICTION,
  MAX_BATCH_DAYS,
  applyPriceOperation,
  assertBatchScope,
  expandDateRange,
  planPriceBatch,
  planRestrictionBatch,
  type RestrictionFields
} from '../src/calendar';
import { DomainError } from '../src/errors';
import { quoteStay, type RatePlan } from '../src/rates';

const ROOM = '11111111-1111-1111-1111-111111111111';

function restriction(overrides: Partial<RestrictionFields> = {}): RestrictionFields {
  return { ...EMPTY_RESTRICTION, roomId: null, channel: 'all', stopSell: false, ...overrides };
}

describe('expandDateRange', () => {
  it('is inclusive on both ends', () => {
    expect(expandDateRange('2026-05-01', '2026-05-03')).toEqual(['2026-05-01', '2026-05-02', '2026-05-03']);
    expect(expandDateRange('2026-05-01', '2026-05-01')).toEqual(['2026-05-01']);
  });

  it('rejects an inverted range and malformed dates', () => {
    expect(() => expandDateRange('2026-05-03', '2026-05-01')).toThrow(DomainError);
    expect(() => expandDateRange('2026-02-30', '2026-03-01')).toThrow(DomainError);
    expect(() => expandDateRange('01/05/2026', '2026-05-02')).toThrow(DomainError);
  });

  it('refuses a range longer than the batch limit', () => {
    expect(() => expandDateRange('2026-01-01', '2026-12-31')).toThrow(/more than/);
    expect(expandDateRange('2026-01-01', '2026-04-02')).toHaveLength(MAX_BATCH_DAYS);
  });
});

describe('applyPriceOperation', () => {
  it('sets an absolute price and validates it', () => {
    expect(applyPriceOperation({ currentMinor: null, baseMinor: 10000 }, { kind: 'set', amountMinor: 12500 })).toBe(12500);
    expect(() => applyPriceOperation({ currentMinor: null, baseMinor: 10000 }, { kind: 'set', amountMinor: 0 })).toThrow(DomainError);
    expect(() =>
      applyPriceOperation({ currentMinor: null, baseMinor: 10000 }, { kind: 'set', amountMinor: 12.5 })
    ).toThrow(DomainError);
  });

  it('applies a percent change to the effective base with half-up rounding', () => {
    expect(applyPriceOperation({ currentMinor: 10000, baseMinor: 10000 }, { kind: 'percent', deltaPct: 10 })).toBe(11000);
    expect(applyPriceOperation({ currentMinor: 10001, baseMinor: 10001 }, { kind: 'percent', deltaPct: -15 })).toBe(8501);
    expect(applyPriceOperation({ currentMinor: 333, baseMinor: 333 }, { kind: 'percent', deltaPct: 50 })).toBe(500);
  });

  it('refuses a percent change without a base and clamps the result to at least one cent', () => {
    expect(() => applyPriceOperation({ currentMinor: null, baseMinor: null }, { kind: 'percent', deltaPct: 5 })).toThrow(
      DomainError
    );
    expect(applyPriceOperation({ currentMinor: 1, baseMinor: 1 }, { kind: 'percent', deltaPct: -95 })).toBe(1);
    expect(() => applyPriceOperation({ currentMinor: 10000, baseMinor: 10000 }, { kind: 'percent', deltaPct: -96 })).toThrow(
      DomainError
    );
  });

  it('removes an explicit price', () => {
    expect(applyPriceOperation({ currentMinor: 9000, baseMinor: 9000 }, { kind: 'remove' })).toBeNull();
  });
});

describe('planPriceBatch', () => {
  const dates = ['2026-05-01', '2026-05-02', '2026-05-03'];

  it('reports create, update and unchanged per night', () => {
    const current = new Map<string, number | null>([
      ['2026-05-01', null],
      ['2026-05-02', 9000],
      ['2026-05-03', 12000]
    ]);
    const result = planPriceBatch({
      dates,
      operation: { kind: 'set', amountMinor: 12000 },
      currentFor: (d) => current.get(d) ?? null,
      baseFor: () => null
    });

    expect(result.map((n) => n.action)).toEqual(['create', 'update', 'unchanged']);
    expect(result[0]).toMatchObject({ currentMinor: null, proposedMinor: 12000 });
    expect(result[1]).toMatchObject({ currentMinor: 9000, proposedMinor: 12000 });
  });

  it('marks removed nights and leaves nights without a row alone', () => {
    const current = new Map<string, number | null>([
      ['2026-05-01', 9000],
      ['2026-05-02', null],
      ['2026-05-03', 12000]
    ]);
    const result = planPriceBatch({
      dates,
      operation: { kind: 'remove' },
      currentFor: (d) => current.get(d) ?? null,
      baseFor: () => null
    });
    expect(result.map((n) => n.action)).toEqual(['remove', 'unchanged', 'remove']);
  });

  it('grows from the effective price on a percent batch and skips filtered weekdays', () => {
    const result = planPriceBatch({
      dates: ['2026-05-01', '2026-05-02'], // Friday, Saturday
      operation: { kind: 'percent', deltaPct: 20 },
      daysOfWeek: [6], // Saturday only
      currentFor: () => null,
      baseFor: (d) => (d === '2026-05-02' ? 10000 : 20000)
    });
    expect(result[0]).toMatchObject({ action: 'skipped', reason: 'day_of_week' });
    expect(result[1]).toMatchObject({ action: 'create', proposedMinor: 12000, baseMinor: 10000, deltaMinor: 2000 });
  });
});

describe('planRestrictionBatch', () => {
  const dates = ['2026-05-01', '2026-05-02'];

  it('creates a row from neutral defaults and preserves existing flags on update', () => {
    const existing = restriction({ stopSell: true, closedToArrival: true });
    const result = planRestrictionBatch({
      dates,
      roomId: ROOM,
      operation: { kind: 'set', channel: 'all', fields: { minStay: 3 } },
      currentFor: (d) => (d === '2026-05-02' ? existing : null)
    });

    expect(result[0]).toMatchObject({ action: 'create', before: null });
    expect(result[0]?.after).toMatchObject({ roomId: ROOM, minStay: 3, stopSell: false, closedToArrival: false });
    expect(result[1]?.action).toBe('update');
    expect(result[1]?.after).toMatchObject({ stopSell: true, closedToArrival: true, minStay: 3 });
  });

  it('reports unchanged when the merged row equals the existing one', () => {
    const result = planRestrictionBatch({
      dates,
      roomId: null,
      operation: { kind: 'set', channel: 'all', fields: { stopSell: true } },
      currentFor: () => restriction({ stopSell: true })
    });
    expect(result.map((r) => r.action)).toEqual(['unchanged', 'unchanged']);
  });

  it('removes existing rows and leaves missing ones untouched', () => {
    const result = planRestrictionBatch({
      dates,
      roomId: null,
      operation: { kind: 'remove', channel: 'booking_engine' },
      currentFor: (d) => (d === '2026-05-01' ? restriction({ channel: 'booking_engine' }) : null)
    });
    expect(result.map((r) => r.action)).toEqual(['remove', 'unchanged']);
    expect(result[0]?.channel).toBe('booking_engine');
  });

  it('refuses an incoherent merged rule instead of writing it', () => {
    expect(() =>
      planRestrictionBatch({
        dates: ['2026-05-01'],
        roomId: null,
        operation: { kind: 'set', channel: 'all', fields: { minStay: 4, maxStay: 2 } },
        currentFor: () => null
      })
    ).toThrow(DomainError);
  });
});

describe('assertBatchScope', () => {
  it('refuses percent changes on a property scope and allows them per room', () => {
    expect(() => assertBatchScope({ kind: 'percent', deltaPct: 10 }, null)).toThrow(/single room/);
    expect(() => assertBatchScope({ kind: 'percent', deltaPct: 10 }, ROOM)).not.toThrow();
    expect(() => assertBatchScope({ kind: 'set', amountMinor: 10000 }, null)).not.toThrow();
  });
});

describe('calendar layer precedence in quoteStay', () => {
  const plans: RatePlan[] = [
    {
      id: 'property-plan',
      roomId: null,
      amountMinor: 10000,
      priority: 0,
      daysOfWeek: null,
      validFrom: '2026-05-01',
      validTo: '2026-05-31',
      minRateMinor: null,
      maxRateMinor: null
    },
    {
      id: 'room-plan',
      roomId: ROOM,
      amountMinor: 15000,
      priority: 0,
      daysOfWeek: null,
      validFrom: '2026-05-01',
      validTo: '2026-05-31',
      minRateMinor: null,
      maxRateMinor: null
    }
  ];

  it('lets a room override beat a property override and a plan', () => {
    const quote = quoteStay(plans, {
      roomId: ROOM,
      checkIn: '2026-05-01',
      checkOut: '2026-05-04',
      baseRateMinor: 9000,
      calendarRates: [
        { id: 'o1', roomId: null, stayDate: '2026-05-01', amountMinor: 11000 },
        { id: 'o2', roomId: ROOM, stayDate: '2026-05-01', amountMinor: 12000 }
      ]
    });
    expect(quote.nights[0]).toMatchObject({ amountMinor: 12000, source: 'calendar', calendarScope: 'room', planId: null });
    expect(quote.nights[1]).toMatchObject({ amountMinor: 15000, source: 'plan', planId: 'room-plan' });
  });

  it('applies a property override only to nights without a room override', () => {
    const quote = quoteStay(plans, {
      roomId: ROOM,
      checkIn: '2026-05-01',
      checkOut: '2026-05-03',
      baseRateMinor: 9000,
      calendarRates: [
        { id: 'o1', roomId: null, stayDate: '2026-05-01', amountMinor: 11000 },
        { id: 'o2', roomId: null, stayDate: '2026-05-02', amountMinor: 11500 }
      ]
    });
    expect(quote.nights.map((n) => [n.amountMinor, n.source, n.calendarScope])).toEqual([
      [11000, 'calendar', 'property'],
      [11500, 'calendar', 'property']
    ]);
    expect(quote.totalMinor).toBe(22500);
  });
});
