import { DomainError } from './errors';
import { addDays, type BusinessDate } from './business-date';

/**
 * Business-date close (spec §3.3, §5, FR-04-06, E2E-08, DEC-05).
 *
 * The business date is the property-local calendar day; it advances exactly once,
 * when its close finishes. A close is a sequence of checkpointed steps: a crash
 * (or a re-invocation) resumes from the stored step. Every step is idempotent, so
 * resuming never duplicates work and the date never advances twice:
 *   prerequisites → room_nights → reconciliation → advance.
 */

export const CLOSE_STATES = ['running', 'closed'] as const;
export type CloseState = (typeof CLOSE_STATES)[number];

export const CLOSE_STEPS = ['prerequisites', 'room_nights', 'reconciliation', 'advance'] as const;
export type CloseStep = (typeof CLOSE_STEPS)[number];

/** A close run as persisted (one row per tenant per business date). */
export interface CloseRun {
  businessDate: BusinessDate;
  state: CloseState;
  /** The NEXT step to execute (checkpoint pointer). */
  step: CloseStep;
  startedAt: string; // ISO-8601
  closedAt: string | null; // ISO-8601
  postedNights: number;
  /** Last prerequisite/validation error, if the run was blocked. */
  error: string | null;
}

/** Stay states that mean the guest was physically in the property (spec §3.2). */
export type PhysicallyPresentStayState = 'in_house' | 'finished';

/**
 * A stay posts a room night for date D iff the guest was physically present
 * (in-house or already checked out — the night was real) and the stay spans D
 * (checkIn <= D < checkOut; the check-out day is exclusive, spec §5).
 */
export function hasNightOn(stayState: string, checkIn: string, checkOut: string, date: string): boolean {
  if (stayState !== 'in_house' && stayState !== 'finished') return false;
  return checkIn <= date && date < checkOut;
}

/** The first step of a fresh close. */
export function startStep(): CloseStep {
  return 'prerequisites';
}

/** The step after `step`, or 'done' when the close has finished. */
export function nextStepAfter(step: CloseStep): CloseStep | 'done' {
  const i = CLOSE_STEPS.indexOf(step);
  if (i < 0) return 'done';
  return i < CLOSE_STEPS.length - 1 ? CLOSE_STEPS[i + 1]! : 'done';
}

/**
 * Idempotency / concurrency rules (E2E-08, FR-04-06):
 * - a date that is already closed cannot be closed again → CLOSE_ALREADY_CLOSED
 *   (re-running a finished close is an idempotent refusal, never a duplicate);
 * - while one close is running, another date cannot be started → CLOSE_IN_PROGRESS;
 * - only the CURRENT business date can be closed → CLOSE_DATE_MISMATCH
 *   (no closing "yesterday" after the date already advanced).
 */
export function assertCanRun(
  run: Pick<CloseRun, 'businessDate' | 'state'> | null,
  requested: BusinessDate,
  currentBusinessDate: BusinessDate
): void {
  if (run?.state === 'closed') {
    if (run.businessDate.date === requested.date) {
      throw new DomainError(`business date ${requested.date} is already closed`, 'CLOSE_ALREADY_CLOSED');
    }
    throw new DomainError(
      `business date ${run.businessDate.date} is already closed; close dates in order`,
      'CLOSE_IN_PROGRESS'
    );
  }
  if (run?.state === 'running' && run.businessDate.date !== requested.date) {
    throw new DomainError(
      `a close for ${run.businessDate.date} is already in progress`,
      'CLOSE_IN_PROGRESS'
    );
  }
  if (currentBusinessDate.date !== requested.date) {
    throw new DomainError(
      `cannot close ${requested.date}: the current business date is ${currentBusinessDate.date}`,
      'CLOSE_DATE_MISMATCH'
    );
  }
}

/**
 * Guard for the advance step (FR-04-06: "la data avanza una sola volta").
 * Returns the new business date. Throws if the pointer already moved.
 */
export function assertCanAdvance(currentBusinessDate: BusinessDate, closing: BusinessDate): BusinessDate {
  if (currentBusinessDate.date !== closing.date) {
    throw new DomainError(
      `business date already advanced (current ${currentBusinessDate.date}); refusing to close ${closing.date}`,
      'CLOSE_DATE_MISMATCH'
    );
  }
  return addDays(closing, 1);
}

/**
 * Reconciliation (E2E-08): posted nights must EXACTLY equal expected nights.
 * "Close fails if the counts differ, without fake success" (FR-04-06).
 */
export function assertReconciled(postedNights: number, expectedNights: number, date: string): void {
  if (postedNights !== expectedNights) {
    throw new DomainError(
      `reconciliation failed for ${date}: posted ${postedNights} nights, expected ${expectedNights}`,
      'CLOSE_RECONCILIATION_FAILED'
    );
  }
}
