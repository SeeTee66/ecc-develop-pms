import { describe, expect, it } from 'vitest';

import { splitDeposit } from '../src/payments';

describe('splitDeposit', () => {
  it('splits 30% and keeps the total exact', () => {
    expect(splitDeposit(20000)).toEqual({ totalMinor: 20000, depositMinor: 6000, balanceMinor: 14000 });
  });

  it('rounds the deposit up, never down', () => {
    // 30% of 3333 = 999.9 → 1000
    const split = splitDeposit(3333);
    expect(split.depositMinor).toBe(1000);
    expect(split.balanceMinor).toBe(2333);
    expect(split.depositMinor + split.balanceMinor).toBe(3333);
  });

  it('supports a full prepayment and rejects nonsense', () => {
    expect(splitDeposit(1000, 100)).toEqual({ totalMinor: 1000, depositMinor: 1000, balanceMinor: 0 });
    expect(() => splitDeposit(0)).toThrow();
    expect(() => splitDeposit(1000, 0)).toThrow();
    expect(() => splitDeposit(1000, 101)).toThrow();
    expect(() => splitDeposit(10.5)).toThrow();
  });
});
