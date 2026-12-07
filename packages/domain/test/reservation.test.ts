import { describe, expect, it } from 'vitest';
import { DomainError, RESERVATION_STATES, assertTransitionReservation, canTransitionReservation, isReservationState, occupiesInventory } from '../src/index.js';

const ALL = RESERVATION_STATES;

describe('reservation state machine (spec §3.2)', () => {
  it.each([
    ['provisional', 'confirmed'],
    ['provisional', 'cancelled'],
    ['confirmed', 'no_show'],
    ['confirmed', 'completed'],
    ['confirmed', 'cancelled'],
    ['no_show', 'completed']
  ])('allows %s → %s', (from, to) => {
    expect(canTransitionReservation(from as never, to as never)).toBe(true);
    assertTransitionReservation(from as never, to as never); // must not throw
  });

  it.each([
    ['provisional', 'no_show'], // no-show requires a confirmed reservation that did not arrive
    ['provisional', 'completed'], // completion comes from stays (§3.2)
    ['cancelled', 'confirmed'], // terminal — corrections create a new reservation
    ['completed', 'no_show'] // terminal
  ])('forbids %s → %s with a comprehensible reason', (from, to) => {
    expect(canTransitionReservation(from as never, to as never)).toBe(false);
    expect(() => assertTransitionReservation(from as never, to as never)).toThrowError(DomainError);
    expect(() => assertTransitionReservation(from as never, to as never)).toThrowError(/allowed/);
  });

  it('is idempotent for same-state transitions', () => {
    assertTransitionReservation('confirmed', 'confirmed'); // no throw
  });

  it.each(ALL)('%s occupies inventory per §3.2', (state) => {
    const expected = state === 'provisional' || state === 'confirmed';
    expect(occupiesInventory(state)).toBe(expected);
  });

  it('validates state strings', () => {
    expect(isReservationState('confirmed')).toBe(true);
    expect(isReservationState('CONFIRMED')).toBe(false);
  });

  it('covers exactly the five minimal states of §3.2', () => {
    expect([...ALL].sort()).toEqual(['cancelled', 'completed', 'confirmed', 'no_show', 'provisional']);
  });
});
