import { DomainError } from './errors';

/** Spec §3.2 — Soggiorno: atteso, in-house, terminato. Distinct object from the commercial reservation (§3.1). */
export const STAY_STATES = ['awaiting', 'in_house', 'finished'] as const;
export type StayState = (typeof STAY_STATES)[number];

const TRANSITIONS: Record<StayState, readonly StayState[]> = {
  awaiting: ['in_house'], // check-in with controls + audit (§3.2)
  in_house: ['finished'], // check-out with controls + audit (§3.2)
  finished: [] // terminal — corrections only with authorization, original events preserved (§3.2)
};

export function canTransitionStay(from: StayState, to: StayState): boolean {
  return TRANSITIONS[from].includes(to);
}

export function assertTransitionStay(from: StayState, to: StayState): void {
  if (from === to) return;
  if (!canTransitionStay(from, to)) {
    const allowed = TRANSITIONS[from].length > 0 ? TRANSITIONS[from].join(', ') : 'none (terminal state)';
    throw new DomainError(`stay cannot move from "${from}" to "${to}"; allowed: ${allowed}`, 'STAY_TRANSITION_FORBIDDEN');
  }
}

export function isStayState(value: unknown): value is StayState {
  return typeof value === 'string' && (STAY_STATES as readonly string[]).includes(value);
}
