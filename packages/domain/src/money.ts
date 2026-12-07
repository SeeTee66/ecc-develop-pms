import { DomainError } from './errors';

/** Monetary amount in integer minor units (cents). Never floats — spec §5 money rules. */
export interface Money {
  amount: number; // integer minor units, signed
  currency: string; // ISO-4217, e.g. 'EUR'
}

export function money(amountMinor: number, currency = 'EUR'): Money {
  if (!Number.isInteger(amountMinor)) {
    throw new DomainError(`money: amount must be integer minor units, got ${amountMinor}`, 'MONEY_INVALID');
  }
  if (!/^[A-Z]{3}$/.test(currency)) {
    throw new DomainError(`money: currency must be ISO-4217 (3 uppercase letters), got "${currency}"`, 'MONEY_INVALID');
  }
  return { amount: amountMinor, currency };
}

function sameCurrency(a: Money, b: Money): void {
  if (a.currency !== b.currency) {
    throw new DomainError(`cannot combine ${a.currency} and ${b.currency}; convert explicitly first`, 'MONEY_CURRENCY_MISMATCH');
  }
}

export function add(a: Money, b: Money): Money { sameCurrency(a, b); return money(a.amount + b.amount, a.currency); }
export function sub(a: Money, b: Money): Money { sameCurrency(a, b); return money(a.amount - b.amount, a.currency); }

/** Multiply by an arbitrary factor (e.g. tax rate), rounding half-up away from zero to minor units. */
export function mul(m: Money, factor: number): Money {
  if (!Number.isFinite(factor)) throw new DomainError(`money.mul: factor must be finite, got ${factor}`, 'MONEY_INVALID');
  const scaled = m.amount * factor;
  const rounded = Math.sign(scaled) * Math.floor(Math.abs(scaled) + 0.5);
  return money(rounded, m.currency);
}

export function cmp(a: Money, b: Money): -1 | 0 | 1 { sameCurrency(a, b); return a.amount < b.amount ? -1 : a.amount > b.amount ? 1 : 0; }
export function isZero(m: Money): boolean { return m.amount === 0; }

/** Human-readable formatting, e.g. money(123456, 'EUR') → "1.234,56 €" (it-IT).
 *  useGrouping is explicit: minimal-ICU Node builds otherwise drop the thousands separator. */
export function formatMinor(m: Money, locale = 'it-IT'): string {
  return new Intl.NumberFormat(locale, { style: 'currency', currency: m.currency, useGrouping: true }).format(m.amount / 100);
}
