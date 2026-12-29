import { describe, expect, it } from 'vitest';
import {
  DomainError,
  actionBudgetExhausted,
  assertActionBudget,
  assertRelativeTrigger,
  relativeTriggerDueDate,
  relativeTriggerStillValid
} from '../src/index.js';

describe('automation relative date triggers (FR-23-03)', () => {
  it('computes the due date as anchor date plus offset, negative offsets before the anchor', () => {
    expect(relativeTriggerDueDate('2026-05-10', 0)).toBe('2026-05-10');
    expect(relativeTriggerDueDate('2026-05-10', -1)).toBe('2026-05-09');
    expect(relativeTriggerDueDate('2026-05-10', 2)).toBe('2026-05-12');
  });

  it('crosses month and year boundaries and handles leap days', () => {
    expect(relativeTriggerDueDate('2026-03-01', -1)).toBe('2026-02-28');
    expect(relativeTriggerDueDate('2026-12-31', 1)).toBe('2027-01-01');
    expect(relativeTriggerDueDate('2028-03-01', -1)).toBe('2028-02-29');
  });

  it('rejects invalid anchor dates and non-integer offsets', () => {
    expect(() => relativeTriggerDueDate('10/05/2026', 0)).toThrowError(DomainError);
    expect(() => relativeTriggerDueDate('2026-05-10', 1.5)).toThrowError(/integer/);
  });

  it('validates the trigger shape and bounds the offset', () => {
    expect(assertRelativeTrigger('arrival', -1)).toEqual({ anchor: 'arrival', offsetDays: -1 });
    expect(assertRelativeTrigger('departure', 30)).toEqual({ anchor: 'departure', offsetDays: 30 });
    expect(() => assertRelativeTrigger('checkout', 0)).toThrowError(/anchor/);
    expect(() => assertRelativeTrigger('arrival', 31)).toThrowError(/between -30 and 30/);
    expect(() => assertRelativeTrigger('departure', -31)).toThrowError(/between -30 and 30/);
  });

  it('keeps an execution valid only while the reservation is live and still anchors that date', () => {
    const base = { state: 'confirmed', anchorDate: '2026-05-10', offsetDays: -1, dueDate: '2026-05-09' };
    expect(relativeTriggerStillValid(base)).toBe(true);
    expect(relativeTriggerStillValid({ ...base, state: 'provisional' })).toBe(true);
    // Reservation moved: the timer for the old due date is no longer valid.
    expect(relativeTriggerStillValid({ ...base, anchorDate: '2026-05-12' })).toBe(false);
    // Reservation cancelled / completed / no-show.
    expect(relativeTriggerStillValid({ ...base, state: 'cancelled' })).toBe(false);
    expect(relativeTriggerStillValid({ ...base, state: 'completed' })).toBe(false);
    expect(relativeTriggerStillValid({ ...base, anchorDate: 'not-a-date' })).toBe(false);
  });
});

describe('automation daily action budget (FR-23-09)', () => {
  it('accepts null (unlimited) and integers within 1..1000, rejects everything else', () => {
    expect(assertActionBudget(null)).toBeNull();
    expect(assertActionBudget(undefined)).toBeNull();
    expect(assertActionBudget(1)).toBe(1);
    expect(assertActionBudget(1000)).toBe(1000);
    expect(() => assertActionBudget(0)).toThrowError(DomainError);
    expect(() => assertActionBudget(1001)).toThrowError(/between 1 and 1000/);
    expect(() => assertActionBudget(1.5)).toThrowError(/integer/);
  });

  it('flags the budget as exhausted only when a budget exists and is reached', () => {
    expect(actionBudgetExhausted(10, null)).toBe(false);
    expect(actionBudgetExhausted(0, 2)).toBe(false);
    expect(actionBudgetExhausted(1, 2)).toBe(false);
    expect(actionBudgetExhausted(2, 2)).toBe(true);
    expect(actionBudgetExhausted(3, 2)).toBe(true);
  });
});
