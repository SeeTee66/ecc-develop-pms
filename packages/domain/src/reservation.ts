import { DomainError } from './errors';

/** Spec §3.2 — Prenotazione: provvisoria, confermata, annullata, no-show, completata. */
export const RESERVATION_STATES = ['provisional', 'confirmed', 'cancelled', 'no_show', 'completed'] as const;
export type ReservationState = (typeof RESERVATION_STATES)[number];

/** §3.2: "Occupazione inventario definita per stato" — provisional and confirmed occupy inventory. */
export function occupiesInventory(state: ReservationState): boolean {
  return state === 'provisional' || state === 'confirmed';
}

const TRANSITIONS: Record<ReservationState, readonly ReservationState[]> = {
  provisional: ['confirmed', 'cancelled'],
  confirmed: ['no_show', 'completed', 'cancelled'],
  // Interpretation (flagged in increment report): a no-show has no stay, so it completes
  // after its charges are processed. §3.2 "completamento da soggiorni" covers the normal path.
  no_show: ['completed'],
  // Terminal — corrections create a NEW reservation; original events are preserved (§3.2).
  cancelled: [],
  completed: []
};

export function canTransitionReservation(from: ReservationState, to: ReservationState): boolean {
  return TRANSITIONS[from].includes(to);
}

export function assertTransitionReservation(from: ReservationState, to: ReservationState): void {
  if (from === to) return; // idempotent no-op
  if (!canTransitionReservation(from, to)) {
    const allowed = TRANSITIONS[from].length > 0 ? TRANSITIONS[from].join(', ') : 'none (terminal state)';
    throw new DomainError(
      `reservation cannot move from "${from}" to "${to}"; allowed: ${allowed}`,
      'RESERVATION_TRANSITION_FORBIDDEN'
    );
  }
}

export function isReservationState(value: unknown): value is ReservationState {
  return typeof value === 'string' && (RESERVATION_STATES as readonly string[]).includes(value);
}
