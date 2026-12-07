import { describe, expect, it } from 'vitest';
import { DomainError, addDays, businessDate, compareBusinessDates, nightsBetween, todayIn } from '../src/index.js';

describe('business-date', () => {
  it('computes the local calendar day for a fixed instant (winter, Rome = UTC+1)', () => {
    // 23:30 UTC + 1h offset = next day 00:30 local
    expect(todayIn('Europe/Rome', new Date('2026-12-31T23:30:00Z')).date).toBe('2027-01-01');
    expect(todayIn('Europe/Rome', new Date('2026-12-31T22:59:00Z')).date).toBe('2026-12-31');
  });

  it('differs across timezones for the same instant', () => {
    const instant = new Date('2026-12-31T23:30:00Z');
    expect(todayIn('Europe/Rome', instant).date).toBe('2027-01-01'); // UTC+1
    expect(todayIn('America/New_York', instant).date).toBe('2026-12-31'); // UTC-5
  });

  it('rejects invalid timezones and dates', () => {
    expect(() => todayIn('Not/AZone')).toThrowError(DomainError);
    expect(() => businessDate('31/12/2026', 'Europe/Rome')).toThrowError(/YYYY-MM-DD/);
  });

  it('does calendar arithmetic across month and year boundaries', () => {
    expect(addDays(businessDate('2026-12-31', 'Europe/Rome'), 1).date).toBe('2027-01-01');
    expect(addDays(businessDate('2028-02-29', 'Europe/Rome'), 1).date).toBe('2028-03-01'); // leap year
    expect(addDays(businessDate('2026-03-01', 'Europe/Rome'), -1).date).toBe('2026-02-28');
  });

  it('compares dates', () => {
    expect(compareBusinessDates(businessDate('2026-01-01', 'Europe/Rome'), businessDate('2026-01-02', 'Europe/Rome'))).toBe(-1);
  });

  it('counts nights and rejects zero-length stays', () => {
    const in_ = businessDate('2026-12-30', 'Europe/Rome');
    const out = businessDate('2027-01-02', 'Europe/Rome');
    expect(nightsBetween(in_, out)).toBe(3);
    expect(() => nightsBetween(in_, in_)).toThrowError(/after check-in/);
  });
});
