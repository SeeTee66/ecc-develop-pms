import { describe, expect, it } from 'vitest';
import { DomainError, STAY_STATES, assertTransitionStay, canTransitionStay } from '../src/index.js';

describe('stay state machine (spec §3.2)', () => {
  it.each([['awaiting', 'in_house'], ['in_house', 'finished']])('allows %s → %s', (from, to) => {
    expect(canTransitionStay(from as never, to as never)).toBe(true);
  });

  it.each([['awaiting', 'finished'], ['finished', 'in_house'], ['finished', 'awaiting']])('forbids %s → %s', (from, to) => {
    expect(canTransitionStay(from as never, to as never)).toBe(false);
    expect(() => assertTransitionStay(from as never, to as never)).toThrowError(DomainError);
  });

  it('covers exactly the three minimal states of §3.2', () => {
    expect([...STAY_STATES].sort()).toEqual(['awaiting', 'finished', 'in_house']);
  });
});
