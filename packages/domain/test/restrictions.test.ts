import { describe, expect, it } from 'vitest';

import { DomainError } from '../src/errors';
import {
  assertDateRestriction,
  evaluateStayRestrictions,
  firstStopSellDate,
  resolveRestriction,
  type DateRestriction
} from '../src/restrictions';

const ROOM = '11111111-1111-1111-1111-111111111111';
const OTHER_ROOM = '22222222-2222-2222-2222-222222222222';

function row(overrides: Partial<DateRestriction> = {}): DateRestriction {
  return {
    stayDate: '2026-05-10',
    roomId: null,
    channel: 'all',
    stopSell: false,
    minStay: null,
    maxStay: null,
    closedToArrival: false,
    closedToDeparture: false,
    minAdvanceDays: null,
    maxAdvanceDays: null,
    ...overrides
  };
}

const CTX = {
  roomId: ROOM,
  checkIn: '2026-05-10',
  checkOut: '2026-05-12',
  businessDate: '2026-05-01',
  channel: 'direct' as const
};

describe('date restrictions (FR-06-03)', () => {
  it('resolves the most specific row instead of merging fields', () => {
    const property = row({ stopSell: false, minStay: 3 });
    const room = row({ roomId: ROOM, minStay: 1, closedToArrival: true });
    const channel = row({ roomId: ROOM, channel: 'booking_engine', stopSell: true });

    expect(resolveRestriction([property], '2026-05-10', ROOM, 'direct')?.minStay).toBe(3);
    expect(resolveRestriction([property, room], '2026-05-10', ROOM, 'direct')).toMatchObject({ minStay: 1, closedToArrival: true });
    // channel-specific room row only applies to its channel
    expect(resolveRestriction([room, channel], '2026-05-10', ROOM, 'booking_engine')?.stopSell).toBe(true);
    expect(resolveRestriction([room, channel], '2026-05-10', ROOM, 'direct')?.stopSell).toBe(false);
    // a row for another room never leaks
    expect(resolveRestriction([row({ roomId: OTHER_ROOM, stopSell: true })], '2026-05-10', ROOM, 'direct')).toBeNull();
  });

  it('refuses two rows with the same scope and channel (unresolved conflict, FR-06-05)', () => {
    expect(() =>
      resolveRestriction([row({ minStay: 2 }), row({ minStay: 3 })], '2026-05-10', ROOM, 'direct')
    ).toThrowError(/ambiguous restrictions/);
  });

  it('treats a channel-specific row as applying only to that channel', () => {
    const rows = [row({ channel: 'booking_engine', stopSell: true })];
    expect(evaluateStayRestrictions(rows, { ...CTX, channel: 'booking_engine' })).toEqual([
      expect.objectContaining({ code: 'STOP_SELL', date: '2026-05-10' }),
    ]);
    expect(evaluateStayRestrictions(rows, CTX)).toEqual([]);
  });

  it('reports stop-sell per night, not on the check-out day', () => {
    const rows = [row({ stayDate: '2026-05-11', stopSell: true }), row({ stayDate: '2026-05-12', stopSell: true })];
    const violations = evaluateStayRestrictions(rows, CTX);
    expect(violations.map((v) => [v.code, v.date])).toEqual([['STOP_SELL', '2026-05-11']]);
  });

  it('enforces minimum and maximum stay on the arrival date', () => {
    expect(evaluateStayRestrictions([row({ minStay: 3 })], CTX)).toEqual([
      expect.objectContaining({ code: 'MIN_STAY', date: '2026-05-10' })
    ]);
    expect(evaluateStayRestrictions([row({ maxStay: 1 })], CTX)).toEqual([
      expect.objectContaining({ code: 'MAX_STAY', date: '2026-05-10' })
    ]);
    expect(evaluateStayRestrictions([row({ minStay: 2, maxStay: 2 })], CTX)).toEqual([]);
  });

  it('enforces closed to arrival on check-in and closed to departure on check-out', () => {
    expect(evaluateStayRestrictions([row({ closedToArrival: true })], CTX)).toEqual([
      expect.objectContaining({ code: 'CLOSED_TO_ARRIVAL', date: '2026-05-10' })
    ]);
    expect(evaluateStayRestrictions([row({ stayDate: '2026-05-12', closedToDeparture: true })], CTX)).toEqual([
      expect.objectContaining({ code: 'CLOSED_TO_DEPARTURE', date: '2026-05-12' })
    ]);
  });

  it('measures advance booking from the property business date', () => {
    const nineDays = { ...CTX, businessDate: '2026-05-01' };
    expect(evaluateStayRestrictions([row({ minAdvanceDays: 14 })], nineDays)).toEqual([
      expect.objectContaining({ code: 'MIN_ADVANCE', date: '2026-05-10' })
    ]);
    expect(evaluateStayRestrictions([row({ minAdvanceDays: 9 })], nineDays)).toEqual([]);
    expect(evaluateStayRestrictions([row({ maxAdvanceDays: 3 })], nineDays)).toEqual([
      expect.objectContaining({ code: 'MAX_ADVANCE', date: '2026-05-10' })
    ]);
  });

  it('finds the first stop-sell date inside a range', () => {
    const rows = [row({ stayDate: '2026-05-13', stopSell: true })];
    expect(firstStopSellDate(rows, '2026-05-10', '2026-05-15', ROOM, 'direct')).toBe('2026-05-13');
    expect(firstStopSellDate(rows, '2026-05-10', '2026-05-13', ROOM, 'direct')).toBeNull();
  });

  it('validates a restriction row', () => {
    expect(() => assertDateRestriction({ ...row(), stopSell: false })).toThrowError(/at least one rule/);
    expect(() => assertDateRestriction({ ...row(), minStay: 0 })).toThrowError(DomainError);
    expect(() => assertDateRestriction({ ...row(), minStay: 4, maxStay: 2 })).toThrowError(/maxStay cannot be lower/);
    expect(() => assertDateRestriction({ ...row(), minAdvanceDays: 5, maxAdvanceDays: 1 })).toThrowError(
      /maxAdvanceDays cannot be lower/
    );
    expect(() => assertDateRestriction({ ...row(), minAdvanceDays: -1 })).toThrowError(/>= 0/);
    expect(() =>
      assertDateRestriction({ ...row(), minStay: 2, maxStay: 3, minAdvanceDays: 0, maxAdvanceDays: 30 })
    ).not.toThrow();
  });
});
