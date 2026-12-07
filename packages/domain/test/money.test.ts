import { describe, expect, it } from 'vitest';
import { DomainError, add, cmp, formatMinor, isZero, money, mul, sub } from '../src/index.js';

describe('money', () => {
  it('rejects non-integer minor units', () => {
    expect(() => money(1.5)).toThrowError(DomainError);
  });

  it('rejects non ISO-4217 currency', () => {
    expect(() => money(10, 'euro')).toThrowError(/ISO-4217/);
  });

  it('adds and subtracts same-currency amounts', () => {
    expect(add(money(100, 'EUR'), money(250, 'EUR')).amount).toBe(350);
    expect(sub(money(100, 'EUR'), money(250, 'EUR')).amount).toBe(-150);
  });

  it('refuses to mix currencies', () => {
    expect(() => add(money(100, 'EUR'), money(100, 'USD'))).toThrowError(/convert explicitly/);
  });

  it('multiplies with half-up rounding away from zero', () => {
    expect(mul(money(100, 'EUR'), 3.5).amount).toBe(350);
    expect(mul(money(101, 'EUR'), 0.5).amount).toBe(51); // 50.5 → 51
    expect(mul(money(-101, 'EUR'), 0.5).amount).toBe(-51);
    expect(mul(money(199, 'EUR'), 0.21).amount).toBe(42); // 41.79 → 42
  });

  it('compares and detects zero', () => {
    expect(cmp(money(1), money(2))).toBe(-1);
    expect(isZero(money(0, 'EUR'))).toBe(true);
  });

  it('formats for humans (it-IT)', () => {
    expect(formatMinor(money(1050, 'EUR'))).toMatch(/10,50/);
    expect(formatMinor(money(123456, 'EUR'))).toMatch(/1\.234/);
  });
});
