/**
 * Deposit arithmetic (T2.3, DEC-04). Money stays in integer minor units; the
 * deposit is rounded UP so the property never under-collects by a cent, and the
 * balance is always total − deposit.
 */
export const DEFAULT_DEPOSIT_PERCENT = 30;

export interface PaymentSplit {
  totalMinor: number;
  depositMinor: number;
  balanceMinor: number;
}

export function splitDeposit(totalMinor: number, percent: number = DEFAULT_DEPOSIT_PERCENT): PaymentSplit {
  if (!Number.isInteger(totalMinor) || totalMinor <= 0) throw new Error('totalMinor must be a positive integer');
  if (!Number.isInteger(percent) || percent <= 0 || percent > 100) throw new Error('percent must be an integer 1..100');

  const depositMinor = Math.ceil((totalMinor * percent) / 100);
  return { totalMinor, depositMinor, balanceMinor: totalMinor - depositMinor };
}
