/**
 * Cancellation terms (DEC-04, T2): the default online policy is "free until 7
 * days before arrival, then the first night". The terms are snapshotted on the
 * reservation at sale time, so changing the default later never rewrites an
 * existing booking.
 */
export const FREE_CANCEL_DAYS = 7;
export const FLEX7_CODE = 'flex7';

export interface CancellationTerms {
  code: string;
  deadline: string; // last day on which cancelling is free (YYYY-MM-DD, property-local)
  penaltyMinor: number; // charged when cancelling after the deadline
}

function isoShift(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function cancellationTerms(checkIn: string, firstNightMinor: number, freeDays = FREE_CANCEL_DAYS): CancellationTerms {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(checkIn)) throw new Error('checkIn must be YYYY-MM-DD');
  if (!Number.isInteger(firstNightMinor) || firstNightMinor < 0) throw new Error('firstNightMinor must be a non-negative integer');
  if (!Number.isInteger(freeDays) || freeDays < 0) throw new Error('freeDays must be a non-negative integer');

  return { code: FLEX7_CODE, deadline: isoShift(checkIn, -freeDays), penaltyMinor: firstNightMinor };
}

/** Penalty due if cancelled on `today` (0 before the deadline, first night after). */
export function cancellationPenalty(terms: CancellationTerms, today: string): number {
  return today <= terms.deadline ? 0 : terms.penaltyMinor;
}
