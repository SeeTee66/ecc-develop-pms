import { describe, expect, it } from 'vitest';

import { analyzeLegacyExport, type LegacyExportInput, type MigrationTarget } from '../src/migration';

function baseExport(): LegacyExportInput {
  return {
    format: 'resmart.legacy-export/1',
    property: { name: 'Hotel Test', timezone: 'Europe/Rome', currency: 'EUR' },
    rooms: [
      { code: '101', name: 'Doppia 101', baseRateMinor: 9000 },
      { code: '102', name: 'Doppia 102', baseRateMinor: 9500 }
    ],
    ratePlans: [
      { code: 'BAR', roomCode: null, name: 'Standard', amountMinor: 9000, validFrom: '2026-01-01', validTo: '2026-12-31' }
    ],
    guests: [
      { code: 'G1', firstName: 'Mario', lastName: 'Rossi', email: 'mario@example.test', phone: null },
      { code: 'G2', firstName: 'Anna', lastName: 'Bianchi', email: 'anna@example.test', phone: null }
    ],
    reservations: [
      {
        code: 'R1',
        roomCode: '101',
        guestCode: 'G1',
        guestName: 'Mario Rossi',
        checkIn: '2026-12-20',
        checkOut: '2026-12-22',
        state: 'confirmed',
        totalMinor: 18000,
        currency: 'EUR',
        nightly: [
          { date: '2026-12-20', amountMinor: 9000 },
          { date: '2026-12-21', amountMinor: 9000 }
        ]
      }
    ],
    openBalances: [{ reservationCode: 'R1', balanceMinor: 5000 }],
    payments: [{ reservationCode: 'R1', amountMinor: 13000 }],
    totals: { receivableMinor: 5000, paymentsMinor: 13000 }
  };
}

function target(overrides: Partial<MigrationTarget> = {}): MigrationTarget {
  return {
    currency: 'EUR',
    timezone: 'Europe/Rome',
    rooms: [],
    reservations: [],
    ...overrides
  };
}

describe('legacy migration dry run (X.4, E2E-15)', () => {
  it('accepts a consistent export and reconciles the declared money', () => {
    const result = analyzeLegacyExport(baseExport(), target());
    expect(result.ready).toBe(true);
    expect(result.blockingCount).toBe(0);
    expect(result.summary).toEqual({
      rooms: 2,
      ratePlans: 1,
      guests: 2,
      reservations: 1,
      nights: 2,
      openBalances: 1,
      payments: 1
    });
    expect(result.reconciliation).toMatchObject({
      declaredReceivableMinor: 5000,
      computedReceivableMinor: 5000,
      receivableDifferenceMinor: 0,
      declaredPaymentsMinor: 13000,
      computedPaymentsMinor: 13000,
      paymentsDifferenceMinor: 0,
      matched: true
    });
  });

  it('blocks when a declared total does not match the rows (saldi discordanti)', () => {
    const exported = baseExport();
    exported.totals.receivableMinor = 6000;
    const result = analyzeLegacyExport(exported, target());
    expect(result.ready).toBe(false);
    expect(result.reconciliation.matched).toBe(false);
    expect(result.issues.map((i) => i.code)).toContain('RECEIVABLE_MISMATCH');
  });

  it('blocks a reservation whose nightly detail misses a night', () => {
    const exported = baseExport();
    exported.reservations[0]!.nightly = [{ date: '2026-12-20', amountMinor: 9000 }];
    const result = analyzeLegacyExport(exported, target());
    const codes = result.issues.map((i) => i.code);
    expect(codes).toContain('NIGHTLY_GAP');
    expect(codes).toContain('NIGHTLY_TOTAL_MISMATCH');
    expect(result.ready).toBe(false);
  });

  it('blocks when the nightly sum differs from the reservation total', () => {
    const exported = baseExport();
    exported.reservations[0]!.totalMinor = 19000;
    const result = analyzeLegacyExport(exported, target());
    expect(result.issues.map((i) => i.code)).toContain('NIGHTLY_TOTAL_MISMATCH');
    expect(result.ready).toBe(false);
  });

  it('blocks duplicate legacy codes', () => {
    const exported = baseExport();
    exported.reservations.push({ ...exported.reservations[0]!, roomCode: '102' });
    const result = analyzeLegacyExport(exported, target());
    expect(result.issues.map((i) => i.code)).toContain('DUPLICATE_RESERVATION_CODE');
  });

  it('blocks references to rooms and guests missing from the export', () => {
    const exported = baseExport();
    exported.reservations[0]!.roomCode = '999';
    exported.reservations[0]!.guestCode = 'G9';
    const result = analyzeLegacyExport(exported, target());
    const codes = result.issues.map((i) => i.code);
    expect(codes).toContain('UNKNOWN_ROOM_REF');
    expect(codes).toContain('UNKNOWN_GUEST_REF');
  });

  it('blocks overlapping reservations inside the export itself', () => {
    const exported = baseExport();
    exported.reservations.push({
      ...exported.reservations[0]!,
      code: 'R2',
      guestCode: 'G2',
      guestName: 'Anna Bianchi',
      checkIn: '2026-12-21',
      checkOut: '2026-12-23',
      nightly: [
        { date: '2026-12-21', amountMinor: 9000 },
        { date: '2026-12-22', amountMinor: 9000 }
      ]
    });
    const result = analyzeLegacyExport(exported, target());
    expect(result.issues.map((i) => i.code)).toContain('OVERLAPPING_RESERVATIONS');
  });

  it('blocks an import that would double-book a night the property already sells', () => {
    const result = analyzeLegacyExport(
      baseExport(),
      target({ rooms: [{ name: 'Doppia 101' }], reservations: [{ roomName: 'Doppia 101', checkIn: '2026-12-21', checkOut: '2026-12-24' }] })
    );
    expect(result.issues.map((i) => i.code)).toContain('EXISTING_RESERVATION_CONFLICT');
    expect(result.ready).toBe(false);
  });

  it('blocks a currency the property does not bill in', () => {
    const exported = baseExport();
    exported.property.currency = 'USD';
    const result = analyzeLegacyExport(exported, target());
    const codes = result.issues.map((i) => i.code);
    expect(codes).toContain('PROPERTY_CURRENCY_MISMATCH');
  });

  it('blocks a reservation priced in a different currency', () => {
    const exported = baseExport();
    exported.reservations[0]!.currency = 'CHF';
    const result = analyzeLegacyExport(exported, target());
    expect(result.issues.map((i) => i.code)).toContain('CURRENCY_MISMATCH');
  });

  it('warns — without blocking — when the export timezone differs', () => {
    const exported = baseExport();
    exported.property.timezone = 'UTC';
    const result = analyzeLegacyExport(exported, target());
    expect(result.ready).toBe(true);
    expect(result.issues).toEqual([
      expect.objectContaining({ severity: 'warning', code: 'PROPERTY_TIMEZONE_MISMATCH' })
    ]);
  });
}
);
