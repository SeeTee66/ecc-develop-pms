import { DomainError } from './errors';

/**
 * Relative-date triggers (FR-23-03): a rule can fire on a calendar day derived
 * from a reservation anchor date instead of on an outbox event. The due date is
 * `anchorDate + offsetDays`, so a negative offset fires before arrival and a
 * positive one after it. The timer is not stored: it is always recomputed from
 * the reservation's current dates, so a date change moves the timer and any
 * pending execution for the old date is no longer valid.
 */
export type AutomationDateAnchor = 'arrival' | 'departure';

export const RELATIVE_TRIGGER_MIN_OFFSET_DAYS = -30;
export const RELATIVE_TRIGGER_MAX_OFFSET_DAYS = 30;

export interface RelativeTrigger {
  anchor: AutomationDateAnchor;
  offsetDays: number;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function toUtcMs(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  return Date.UTC(y ?? 0, (m ?? 1) - 1, d ?? 1);
}

function fromUtcMs(ms: number): string {
  const dt = new Date(ms);
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

/** Validates the shape of a relative-date trigger; rejects unknown anchors and out-of-range offsets. */
export function assertRelativeTrigger(anchor: string, offsetDays: number): RelativeTrigger {
  if (anchor !== 'arrival' && anchor !== 'departure') {
    throw new DomainError(`invalid relative trigger anchor "${anchor}" (expected arrival or departure)`, 'AUTOMATION_TRIGGER_INVALID');
  }
  if (!Number.isInteger(offsetDays) || offsetDays < RELATIVE_TRIGGER_MIN_OFFSET_DAYS || offsetDays > RELATIVE_TRIGGER_MAX_OFFSET_DAYS) {
    throw new DomainError(
      `relative trigger offset must be an integer between ${RELATIVE_TRIGGER_MIN_OFFSET_DAYS} and ${RELATIVE_TRIGGER_MAX_OFFSET_DAYS}, got ${offsetDays}`,
      'AUTOMATION_TRIGGER_INVALID'
    );
  }
  return { anchor, offsetDays };
}

/** Calendar day on which a relative trigger becomes due (anchor date plus offset, negative = before). */
export function relativeTriggerDueDate(anchorDate: string, offsetDays: number): string {
  if (!DATE_RE.test(anchorDate)) throw new DomainError(`invalid anchor date "${anchorDate}" (expected YYYY-MM-DD)`, 'BUSINESS_DATE_INVALID');
  if (!Number.isInteger(offsetDays)) throw new DomainError(`relative trigger offset must be an integer, got ${offsetDays}`, 'AUTOMATION_TRIGGER_INVALID');
  return fromUtcMs(toUtcMs(anchorDate) + offsetDays * 86_400_000);
}

/**
 * A relative-date execution stays valid only while the reservation is still live
 * (provisional/confirmed) and its current anchor date still maps to the due date
 * that produced the execution. Otherwise the execution is cancelled (FR-23-03).
 */
/**
 * Daily action budget (FR-23-09): anti-loop guard for runaway triggers. A rule
 * with `maxRunsPerDay` performs at most that many actions per property
 * business day; further causes are skipped with an explicit reason until the
 * next business date. `null` means no budget.
 */
export const AUTOMATION_MAX_RUNS_PER_DAY_CEILING = 1000;

export function assertActionBudget(maxRunsPerDay: number | null | undefined): number | null {
  if (maxRunsPerDay === null || maxRunsPerDay === undefined) return null;
  if (!Number.isInteger(maxRunsPerDay) || maxRunsPerDay < 1 || maxRunsPerDay > AUTOMATION_MAX_RUNS_PER_DAY_CEILING) {
    throw new DomainError(
      `daily action budget must be an integer between 1 and ${AUTOMATION_MAX_RUNS_PER_DAY_CEILING}, got ${maxRunsPerDay}`,
      'AUTOMATION_BUDGET_INVALID'
    );
  }
  return maxRunsPerDay;
}

/** True when the rule already performed its daily budget of actions. */
export function actionBudgetExhausted(actionsToday: number, maxRunsPerDay: number | null): boolean {
  return maxRunsPerDay !== null && actionsToday >= maxRunsPerDay;
}

export function relativeTriggerStillValid(input: {
  state: string;
  anchorDate: string;
  offsetDays: number;
  dueDate: string;
}): boolean {
  if (input.state !== 'confirmed' && input.state !== 'provisional') return false;
  try {
    return relativeTriggerDueDate(input.anchorDate, input.offsetDays) === input.dueDate;
  } catch {
    return false;
  }
}
