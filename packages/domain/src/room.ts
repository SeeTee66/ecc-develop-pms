import { DomainError } from './errors';

/**
 * Spec §3.2: "Non usare un solo campo per stato commerciale, occupazione fisica, pulizia e manutenzione."
 * Room state is therefore split into independent axes.
 */

/** Camera — pulizia: sporca, in pulizia, pulita, ispezionata. Independent from occupancy and maintenance (§3.2). */
export const CLEANING_STATES = ['dirty', 'in_cleaning', 'clean', 'inspected'] as const;
export type CleaningState = (typeof CLEANING_STATES)[number];

const CLEANING_TRANSITIONS: Record<CleaningState, readonly CleaningState[]> = {
  dirty: ['in_cleaning'],
  in_cleaning: ['clean', 'dirty'], // re-dirtied while cleaning
  clean: ['inspected', 'in_cleaning'],
  inspected: ['in_cleaning'] // re-dirtied after inspection → back to cycle
};

export function canTransitionCleaning(from: CleaningState, to: CleaningState): boolean {
  return CLEANING_TRANSITIONS[from].includes(to);
}

export function assertTransitionCleaning(from: CleaningState, to: CleaningState): void {
  if (from === to) return;
  if (!canTransitionCleaning(from, to)) {
    const allowed = CLEANING_TRANSITIONS[from].length > 0 ? CLEANING_TRANSITIONS[from].join(', ') : 'none';
    throw new DomainError(`room cleaning cannot move from "${from}" to "${to}"; allowed: ${allowed}`, 'ROOM_CLEANING_TRANSITION_FORBIDDEN');
  }
}

/** Camera — tecnica: disponibile, fuori servizio, fuori inventario. Blocks are interval-based with explicit sellable impact (§3.2). */
export const TECHNICAL_STATES = ['available', 'out_of_service', 'out_of_inventory'] as const;
export type TechnicalState = (typeof TECHNICAL_STATES)[number];

/** Sellable impact: only 'available' rooms count toward sellable inventory. */
export function isSellable(technical: TechnicalState): boolean {
  return technical === 'available';
}

export function isCleaningState(value: unknown): value is CleaningState {
  return typeof value === 'string' && (CLEANING_STATES as readonly string[]).includes(value);
}

export function isTechnicalState(value: unknown): value is TechnicalState {
  return typeof value === 'string' && (TECHNICAL_STATES as readonly string[]).includes(value);
}
