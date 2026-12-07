import { describe, expect, it } from 'vitest';
import { DomainError, assertTransitionCleaning, canTransitionCleaning, isSellable } from '../src/index.js';

describe('room state axes (spec §3.2 — separate fields, not one)', () => {
  it.each([['dirty', 'in_cleaning'], ['in_cleaning', 'clean'], ['clean', 'inspected'], ['inspected', 'in_cleaning']])('cleaning allows %s → %s', (from, to) => {
    expect(canTransitionCleaning(from as never, to as never)).toBe(true);
  });

  it.each([['dirty', 'clean'], ['dirty', 'inspected'], ['clean', 'dirty']])('cleaning forbids %s → %s', (from, to) => {
    expect(canTransitionCleaning(from as never, to as never)).toBe(false);
    expect(() => assertTransitionCleaning(from as never, to as never)).toThrowError(DomainError);
  });

  it('only "available" rooms are sellable', () => {
    expect(isSellable('available')).toBe(true);
    expect(isSellable('out_of_service')).toBe(false);
    expect(isSellable('out_of_inventory')).toBe(false);
  });
});
