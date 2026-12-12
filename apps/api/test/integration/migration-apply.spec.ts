/**
 * Legacy migration APPLY phase (X.4b, E2E-15, DEC-23).
 * The invariant under test: nothing is written without an APPROVED run, the
 * payload presented at apply time must be byte-identical to the reconciled one,
 * a run is applied at most once, and the write is complete and consistent —
 * rooms, guests, reservations with frozen nightly detail, stays and the opening
 * folio balance — or it does not happen at all.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { bootApp, shutdownApp, type TestApp } from './app';
import { ApiClient } from './index';

interface MigrationRun {
  id: string;
  sourceLabel: string;
  status: string;
  blockingCount: number;
  approvedAt: string | null;
  appliedAt: string | null;
  applyNote: string | null;
  appliedCounts: {
    roomsCreated: number;
    roomsReused: number;
    guestsCreated: number;
    guestsReused: number;
    reservations: number;
    rateNights: number;
    stays: number;
    folios: number;
    openingBalanceMinor: number;
    openingBalancesSkipped: number;
  } | null;
}

function envelope(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    format: 'resmart.legacy-export/1',
    property: { name: 'Hotel Legacy Apply', timezone: 'Europe/Rome', currency: 'EUR' },
    rooms: [
      { code: '301', name: 'Matrimoniale 301', baseRateMinor: 12000 },
      { code: '302', name: 'Doppia 302', baseRateMinor: 9500 }
    ],
    ratePlans: [],
    guests: [
      { code: 'G1', firstName: 'Anna', lastName: 'Bianchi', email: 'anna@legacy.test', phone: null },
      { code: 'G2', firstName: 'Paolo', lastName: 'Neri', email: null, phone: '+390200000000' }
    ],
    reservations: [
      {
        code: 'A-1',
        roomCode: '301',
        guestCode: 'G1',
        guestName: 'Anna Bianchi',
        checkIn: '2028-05-10',
        checkOut: '2028-05-12',
        state: 'confirmed',
        totalMinor: 24000,
        currency: 'EUR',
        nightly: [
          { date: '2028-05-10', amountMinor: 12000 },
          { date: '2028-05-11', amountMinor: 12000 }
        ]
      },
      {
        code: 'A-2',
        roomCode: '302',
        guestCode: 'G2',
        guestName: 'Paolo Neri',
        checkIn: '2028-05-13',
        checkOut: '2028-05-14',
        state: 'completed',
        totalMinor: 9500,
        currency: 'EUR',
        nightly: [{ date: '2028-05-13', amountMinor: 9500 }]
      }
    ],
    openBalances: [{ reservationCode: 'A-1', balanceMinor: 4000 }],
    payments: [{ reservationCode: 'A-1', amountMinor: 20000 }],
    totals: { receivableMinor: 4000, paymentsMinor: 20000 },
    ...overrides
  };
}

describe('legacy migration apply (X.4b)', () => {
  let testApp: TestApp;
  let hotel: ApiClient;
  let other: ApiClient;
  let approvedRunId: string;
  let draftRunId: string;

  beforeAll(async () => {
    testApp = await bootApp();

    hotel = new ApiClient(testApp.baseUrl);
    const created = await hotel.createTenant({
      name: 'Hotel Applica',
      timezone: 'Europe/Rome',
      adminEmail: 'apply@e2e.test',
      adminPassword: 'supersecret1',
      adminName: 'Chiara Direttrice'
    });
    hotel.setToken(created.data.token);

    // A room the export also carries: apply must reuse it, never duplicate it.
    await hotel.createRoom({ name: 'Matrimoniale 301', baseRate: { amount: 11000, currency: 'EUR' } });

    const otherTenant = new ApiClient(testApp.baseUrl);
    const second = await otherTenant.createTenant({
      name: 'Hotel Confinante',
      timezone: 'Europe/Rome',
      adminEmail: 'confinante@e2e.test',
      adminPassword: 'supersecret1',
      adminName: 'Altro Direttore'
    });
    otherTenant.setToken(second.data.token);
    other = otherTenant;
  }, 240_000);

  afterAll(async () => {
    await shutdownApp(testApp);
  }, 120_000);

  it('refuses to write from a run that was never approved and writes nothing', async () => {
    const draft = await hotel.raw<MigrationRun>('POST', '/migration/dry-runs', {
      sourceLabel: 'export non approvato',
      envelope: envelope()
    });
    expect(draft.status).toBe(201);
    expect(draft.data.blockingCount).toBe(0);
    draftRunId = draft.data.id;

    const before = await hotel.listRooms();
    const refused = await hotel.raw<{ code: string }>('POST', '/migration/runs/' + draftRunId + '/apply', {
      envelope: envelope(),
      note: 'provo ad applicare senza approvazione'
    });
    expect(refused.status).toBe(409);
    expect(refused.data.code).toBe('MIGRATION_NOT_APPROVED');

    const after = await hotel.listRooms();
    expect(after.data.length).toBe(before.data.length);
  });

  it('approves the run and rejects a payload that differs from the reconciled one', async () => {
    const approved = await hotel.raw<MigrationRun>('POST', '/migration/runs/' + draftRunId + '/approve', {
      note: 'finestra notturna 12/12, vecchio sistema spento alle 02:00'
    });
    expect(approved.status).toBe(201);
    expect(approved.data.status).toBe('approved');
    approvedRunId = approved.data.id;

    const tampered = envelope({ rooms: [{ code: '301', name: 'Matrimoniale 301', baseRateMinor: 99999 }] });
    const mismatch = await hotel.raw<{ code: string }>('POST', '/migration/runs/' + approvedRunId + '/apply', {
      envelope: tampered,
      note: 'payload alterato'
    });
    expect(mismatch.status).toBe(409);
    expect(mismatch.data.code).toBe('MIGRATION_PAYLOAD_MISMATCH');

    const run = await hotel.raw<MigrationRun>('GET', '/migration/runs/' + approvedRunId);
    expect(run.data.status).toBe('approved');
    expect(run.data.appliedAt).toBeNull();
  });

  it('applies the approved payload end-to-end and records what was created vs reused', async () => {
    const applied = await hotel.raw<MigrationRun>('POST', '/migration/runs/' + approvedRunId + '/apply', {
      envelope: envelope(),
      note: 'applicato in finestra notturna, verificato dal direttore'
    });
    expect(applied.status).toBe(201);
    expect(applied.data.status).toBe('applied');
    expect(applied.data.appliedAt).toBeTruthy();
    expect(applied.data.applyNote).toContain('finestra notturna');
    expect(applied.data.appliedCounts).toEqual({
      roomsCreated: 1,
      roomsReused: 1,
      guestsCreated: 2,
      guestsReused: 0,
      reservations: 2,
      rateNights: 3,
      stays: 2,
      folios: 1,
      openingBalanceMinor: 4000,
      openingBalancesSkipped: 0
    });

    const rooms = await hotel.listRooms();
    expect(rooms.data.filter((room) => room.name === 'Matrimoniale 301')).toHaveLength(1);
    const double = rooms.data.find((room) => room.name === 'Doppia 302');
    expect(double).toBeDefined();

    const guests = await hotel.listGuests();
    expect(guests.data.find((guest) => guest.email === 'anna@legacy.test')).toBeDefined();
    expect(guests.data.find((guest) => guest.lastName === 'Neri')).toBeDefined();

    const reservations = await hotel.listReservations();
    const imported = reservations.data.find((reservation) => reservation.guestName === 'Anna Bianchi');
    expect(imported).toBeDefined();
    expect(imported!.state).toBe('confirmed');
    expect(rooms.data.find((room) => room.id === imported!.roomId)?.name).toBe('Matrimoniale 301');

    const price = await hotel.getReservationPrice(imported!.id);
    expect(price.status).toBe(200);
    expect(price.data.subtotal.amount).toBe(24000);
    expect(price.data.total.amount).toBe(24000);
    expect(price.data.nights.map((night) => [night.date, night.amount.amount])).toEqual([
      ['2028-05-10', 12000],
      ['2028-05-11', 12000]
    ]);

    const completed = reservations.data.find((reservation) => reservation.guestName === 'Paolo Neri');
    expect(completed!.state).toBe('completed');

    const stays = await hotel.listStays();
    const stay = stays.data.find((candidate) => candidate.reservationId === imported!.id);
    expect(stay).toBeDefined();
    expect(stay!.state).toBe('awaiting');
    const finished = stays.data.find((candidate) => candidate.reservationId === completed!.id);
    expect(finished!.state).toBe('finished');

    const folio = await hotel.folioByStay(stay!.id);
    expect(folio.status).toBe(200);
    expect(folio.data.status).toBe('open');
    expect(folio.data.balance.amount).toBe(4000);
    expect(folio.data.movements).toHaveLength(1);
    expect(folio.data.movements[0]!.description).toContain('Saldo iniziale');
  });

  it('refuses a second apply of the same run and keeps the data untouched', async () => {
    const before = await hotel.listReservations();
    const again = await hotel.raw<{ code: string }>('POST', '/migration/runs/' + approvedRunId + '/apply', {
      envelope: envelope(),
      note: 'seconda applicazione'
    });
    expect(again.status).toBe(409);
    expect(again.data.code).toBe('MIGRATION_ALREADY_APPLIED');

    const approveAgain = await hotel.raw<{ code: string }>('POST', '/migration/runs/' + approvedRunId + '/approve', {
      note: 'riapprovo'
    });
    expect(approveAgain.status).toBe(409);
    expect(approveAgain.data.code).toBe('MIGRATION_ALREADY_APPLIED');

    const after = await hotel.listReservations();
    expect(after.data.length).toBe(before.data.length);
  });

  it('keeps the run isolated by tenant', async () => {
    const foreign = await other.raw('POST', '/migration/runs/' + approvedRunId + '/apply', {
      envelope: envelope(),
      note: 'applicazione da un altro hotel'
    });
    expect(foreign.status).toBe(404);
  });
});
