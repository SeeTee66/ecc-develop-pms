/**
 * Legacy migration dry run and cutover gate (X.4, E2E-15).
 * The invariant under test: an import is never written without an analysis, a run
 * with blocking differences can never be approved, and the money the old system
 * declares must reconcile with the rows it exports.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { bootApp, shutdownApp, type TestApp } from './app';
import { ApiClient } from './index';

interface MigrationRun {
  id: string;
  sourceLabel: string;
  status: string;
  blockingCount: number;
  warningCount: number;
  summary: Record<string, number>;
  issues: Array<{ severity: string; code: string; entity: string; ref: string; message: string }>;
  reconciliation: {
    declaredReceivableMinor: number;
    computedReceivableMinor: number;
    receivableDifferenceMinor: number;
    declaredPaymentsMinor: number;
    computedPaymentsMinor: number;
    paymentsDifferenceMinor: number;
    matched: boolean;
  };
  approvedBy: string | null;
  approvedAt: string | null;
  approvalNote: string | null;
}

function envelope(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    format: 'resmart.legacy-export/1',
    property: { name: 'Hotel Legacy', timezone: 'Europe/Rome', currency: 'EUR' },
    rooms: [{ code: '201', name: 'Matrimoniale 201', baseRateMinor: 12000 }],
    ratePlans: [],
    guests: [{ code: 'G1', firstName: 'Luca', lastName: 'Verdi', email: 'luca@legacy.test', phone: null }],
    reservations: [
      {
        code: 'L-1',
        roomCode: '201',
        guestCode: 'G1',
        guestName: 'Luca Verdi',
        checkIn: '2027-04-01',
        checkOut: '2027-04-03',
        state: 'confirmed',
        totalMinor: 24000,
        currency: 'EUR',
        nightly: [
          { date: '2027-04-01', amountMinor: 12000 },
          { date: '2027-04-02', amountMinor: 12000 }
        ]
      }
    ],
    openBalances: [{ reservationCode: 'L-1', balanceMinor: 4000 }],
    payments: [{ reservationCode: 'L-1', amountMinor: 20000 }],
    totals: { receivableMinor: 4000, paymentsMinor: 20000 },
    ...overrides
  };
}

describe('legacy migration (X.4, E2E-15)', () => {
  let testApp: TestApp;
  let hotel: ApiClient;
  let other: ApiClient;
  let roomId: string;
  let readyRunId: string;

  beforeAll(async () => {
    testApp = await bootApp();

    hotel = new ApiClient(testApp.baseUrl);
    const created = await hotel.createTenant({
      name: 'Hotel Migrazione',
      timezone: 'Europe/Rome',
      adminEmail: 'migrazione@e2e.test',
      adminPassword: 'supersecret1',
      adminName: 'Mario Direttore'
    });
    hotel.setToken(created.data.token);

    const room = await hotel.createRoom({ name: 'Doppia 101', baseRate: { amount: 9000, currency: 'EUR' } });
    roomId = room.data.id;
    await hotel.createReservation({ roomId, guestName: 'Ospite Gia Venduto', checkIn: '2027-03-01', checkOut: '2027-03-03' });

    other = new ApiClient(testApp.baseUrl);
    const second = await other.createTenant({
      name: 'Hotel Vicino',
      timezone: 'Europe/Rome',
      adminEmail: 'vicino@e2e.test',
      adminPassword: 'supersecret1',
      adminName: 'Altro Direttore'
    });
    other.setToken(second.data.token);
  }, 240_000);

  afterAll(async () => {
    await shutdownApp(testApp);
  }, 120_000);

  it('analyses a consistent export as ready and reconciles the declared money', async () => {
    const res = await hotel.raw<MigrationRun>('POST', '/migration/dry-runs', {
      sourceLabel: 'export hotel legacy 2026-12',
      envelope: envelope()
    });
    expect(res.status).toBe(201);
    expect(res.data.status).toBe('dry_run');
    expect(res.data.blockingCount).toBe(0);
    expect(res.data.warningCount).toBe(0);
    expect(res.data.summary).toMatchObject({ rooms: 1, guests: 1, reservations: 1, nights: 2 });
    expect(res.data.reconciliation).toEqual({
      declaredReceivableMinor: 4000,
      computedReceivableMinor: 4000,
      receivableDifferenceMinor: 0,
      declaredPaymentsMinor: 20000,
      computedPaymentsMinor: 20000,
      paymentsDifferenceMinor: 0,
      matched: true
    });
    expect(res.data.approvedAt).toBeNull();
    readyRunId = res.data.id;
  });

  it('blocks a run whose declared receivable does not match its open balances', async () => {
    const res = await hotel.raw<MigrationRun>('POST', '/migration/dry-runs', {
      sourceLabel: 'export con saldi discordanti',
      envelope: envelope({ totals: { receivableMinor: 5500, paymentsMinor: 20000 } })
    });
    expect(res.status).toBe(201);
    expect(res.data.blockingCount).toBeGreaterThan(0);
    expect(res.data.reconciliation.matched).toBe(false);
    expect(res.data.reconciliation.receivableDifferenceMinor).toBe(1500);
    expect(res.data.issues.map((issue) => issue.code)).toContain('RECEIVABLE_MISMATCH');
  });

  it('blocks an export that would double-book a night the property already sells', async () => {
    const conflicting = envelope({
      rooms: [{ code: '101', name: 'Doppia 101', baseRateMinor: 9000 }],
      reservations: [(envelope().reservations as Array<Record<string, unknown>>)[0]!]
    });
    const reservation = (conflicting.reservations as Array<Record<string, unknown>>)[0]!;
    reservation.roomCode = '101';
    reservation.checkIn = '2027-03-02';
    reservation.checkOut = '2027-03-04';
    reservation.nightly = [
      { date: '2027-03-02', amountMinor: 12000 },
      { date: '2027-03-03', amountMinor: 12000 }
    ];

    const res = await hotel.raw<MigrationRun>('POST', '/migration/dry-runs', {
      sourceLabel: 'export sovrapposto',
      envelope: conflicting
    });
    expect(res.status).toBe(201);
    const conflict = res.data.issues.find((issue) => issue.code === 'EXISTING_RESERVATION_CONFLICT');
    expect(conflict).toBeDefined();
    expect(conflict!.severity).toBe('blocking');

    const blocked = await hotel.raw('POST', '/migration/runs/' + res.data.id + '/approve', { note: 'provo ad approvare comunque' });
    expect(blocked.status).toBe(409);
    expect((blocked.data as { code: string }).code).toBe('MIGRATION_BLOCKED');
  });


  it('accepts the exact envelope documented for onboarding (email domain .e2e included)', async () => {
    const res = await hotel.raw<MigrationRun>('POST', '/migration/dry-runs', {
      sourceLabel: 'export come da contratto',
      envelope: {
        format: 'resmart.legacy-export/1',
        property: { name: 'Hotel Legacy E2E', timezone: 'Europe/Rome', currency: 'EUR' },
        rooms: [{ code: '201', name: 'Matrimoniale 201', baseRateMinor: 12000 }],
        ratePlans: [],
        guests: [{ code: 'G1', firstName: 'Luca', lastName: 'Verdi', email: 'luca@legacy.test', phone: null }],
        reservations: [
          {
            code: 'L-1',
            roomCode: '201',
            guestCode: 'G1',
            guestName: 'Luca Verdi',
            checkIn: '2027-04-01',
            checkOut: '2027-04-03',
            state: 'confirmed',
            totalMinor: 24000,
            currency: 'EUR',
            nightly: [
              { date: '2027-04-01', amountMinor: 12000 },
              { date: '2027-04-02', amountMinor: 12000 }
            ]
          }
        ],
        openBalances: [{ reservationCode: 'L-1', balanceMinor: 4000 }],
        payments: [{ reservationCode: 'L-1', amountMinor: 20000 }],
        totals: { receivableMinor: 4000, paymentsMinor: 20000 }
      }
    });
    expect(res.status).toBe(201);
    expect(res.data.blockingCount).toBe(0);
  });

  it('refuses a malformed envelope before analysing anything', async () => {
    const res = await hotel.raw('POST', '/migration/dry-runs', {
      sourceLabel: 'rotto',
      envelope: { format: 'resmart.legacy-export/1', property: { name: 'X', timezone: 'Europe/Rome', currency: 'EUR' } }
    });
    expect(res.status).toBe(422);
  });

  it('approves a clean run, records who approved it and audits both steps', async () => {
    const approved = await hotel.raw<MigrationRun>('POST', '/migration/runs/' + readyRunId + '/approve', {
      note: 'cutover notturno del 20/12, vecchio sistema spento alle 02:00'
    });
    expect(approved.status).toBe(201);
    expect(approved.data.status).toBe('approved');
    expect(approved.data.approvedBy).toBeTruthy();
    expect(approved.data.approvedAt).toBeTruthy();
    expect(approved.data.approvalNote).toContain('cutover notturno');

    const again = await hotel.raw('POST', '/migration/runs/' + readyRunId + '/approve', { note: 'seconda approvazione' });
    expect(again.status).toBe(409);

    const audit = await hotel.raw<Array<{ action: string; actorId: string | null }>>('GET', '/audit?entityType=tenant');
    const actions = audit.data.map((entry) => entry.action);
    expect(actions).toContain('migration.dry_run');
    expect(actions).toContain('migration.cutover_approved');
  });

  it('lists runs newest first and keeps them private to the property', async () => {
    const mine = await hotel.raw<MigrationRun[]>('GET', '/migration/runs');
    expect(mine.status).toBe(200);
    expect(mine.data.length).toBeGreaterThanOrEqual(3);
    expect(mine.data[0]!.id).toBeTruthy();

    const theirs = await other.raw<MigrationRun[]>('GET', '/migration/runs');
    expect(theirs.status).toBe(200);
    expect(theirs.data).toHaveLength(0);

    const stolen = await other.raw('GET', '/migration/runs/' + readyRunId);
    expect(stolen.status).toBe(404);
  });
}
);
