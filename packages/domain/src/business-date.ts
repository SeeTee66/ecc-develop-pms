import { DomainError } from './errors';

/** A calendar day in a property's local timezone (spec §5: business date = property local calendar day, closes at midnight). */
export interface BusinessDate {
  /** YYYY-MM-DD in the property's local calendar. */
  date: string;
  /** IANA timezone of the property, e.g. 'Europe/Rome'. */
  timezone: string;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function assertTimezone(timezone: string): void {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone });
  } catch {
    throw new DomainError(`invalid IANA timezone "${timezone}"`, 'TIMEZONE_INVALID');
  }
}

export function businessDate(date: string, timezone: string): BusinessDate {
  if (!DATE_RE.test(date)) throw new DomainError(`invalid business date "${date}" (expected YYYY-MM-DD)`, 'BUSINESS_DATE_INVALID');
  assertTimezone(timezone);
  return { date, timezone };
}

/** Current calendar day in the given timezone. */
export function todayIn(timezone: string, now: Date = new Date()): BusinessDate {
  assertTimezone(timezone);
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? '';
  return { date: `${get('year')}-${get('month')}-${get('day')}`, timezone };
}

function toUtcMs(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  return Date.UTC(y ?? 0, (m ?? 1) - 1, d ?? 1);
}

function fromUtcMs(ms: number): string {
  const dt = new Date(ms);
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

/** Calendar arithmetic on the local date (no DST involved — a calendar day is a calendar day). */
export function addDays(bd: BusinessDate, days: number): BusinessDate {
  if (!Number.isInteger(days)) throw new DomainError(`addDays: days must be an integer, got ${days}`, 'BUSINESS_DATE_INVALID');
  return { date: fromUtcMs(toUtcMs(bd.date) + days * 86_400_000), timezone: bd.timezone };
}

export function compareBusinessDates(a: BusinessDate, b: BusinessDate): -1 | 0 | 1 {
  const x = toUtcMs(a.date);
  const y = toUtcMs(b.date);
  return x < y ? -1 : x > y ? 1 : 0;
}

/** Nights between check-in and check-out (check-out day not counted). Throws if zero/negative. */
export function nightsBetween(checkIn: BusinessDate, checkOut: BusinessDate): number {
  const n = Math.round((toUtcMs(checkOut.date) - toUtcMs(checkIn.date)) / 86_400_000);
  if (n <= 0) {
    throw new DomainError(`check-out must be after check-in (${checkIn.date} → ${checkOut.date})`, 'STAY_INVALID');
  }
  return n;
}
