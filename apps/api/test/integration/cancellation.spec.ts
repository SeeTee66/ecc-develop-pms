/**
 * Cancellation terms (T2, DEC-04): "free until 7 days before arrival, then the
 * first night", snapshotted on the sale and quotable before cancelling.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { bootApp, shutdownApp, type TestApp } from './app';
import { ApiClient } from './index';
import { runAsSuperuser } from './setup';

describe('cancellation terms (T2)', () => {
  let testApp: TestApp;
  let admin: ApiClient;
  let reservationId: string;

  beforeAll(async () => {
    testApp = await bootApp();
    admin = new ApiClient(testApp.baseUrl);
    const tenant = await admin.createTenant({
      name: 'Hotel Cancellazioni',
      timezone: 'Europe/Rome',
      adminEmail: 'cancel@e2e.test',
      adminPassword: 'supersecret1',
      adminName: 'Cancel Admin'
    });
    admin.setToken(tenant.data.token);

    const room = await admin.createRoom({ name: 'Doppia Cancellazione', baseRate: { amount: 12000, currency: 'EUR' } });
    const reservation = await admin.createReservation({
      roomId: room.data.id,
      guestName: 'Signora Cancella',
      checkIn: '2026-05-10',
      checkOut: '2026-05-12'
    });
    expect(reservation.status).toBe(201);
    reservationId = reservation.data.id;
  }, 240_000);

  afterAll(async () => {
    await shutdownApp(testApp);
  }, 120_000);

  it('snapshots flex7 terms at sale time', async () => {
    const reservation = await admin.getReservation(reservationId);
    expect(reservation.data.cancellation).not.toBeNull();
    expect(reservation.data.cancellation?.code).toBe('flex7');
    expect(reservation.data.cancellation?.deadline).toBe('2026-05-03'); // 7 days before check-in
    expect(reservation.data.cancellation?.penalty.amount).toBe(12000); // first night
  });

  it('quotes zero before the deadline and the first night after it', async () => {
    await runAsSuperuser(`update tenants set business_date = '2026-04-01'`);
    const free = await admin.getCancellationQuote(reservationId);
    expect(free.status).toBe(200);
    expect(free.data.chargeable).toBe(false);
    expect(free.data.penalty.amount).toBe(0);

    // Move the property date past the deadline (superuser: test-only).
    await runAsSuperuser(`update tenants set business_date = '2026-05-04'`);
    const late = await admin.getCancellationQuote(reservationId);
    expect(late.data.chargeable).toBe(true);
    expect(late.data.penalty.amount).toBe(12000);

    await runAsSuperuser(`update tenants set business_date = '2026-04-01'`);
  });

  it('cancels the reservation without touching the snapshot', async () => {
    const cancelled = await admin.updateReservationState(reservationId, { to: 'cancelled', reason: 'imprevisto' });
    expect(cancelled.status).toBe(200);
    expect(cancelled.data.state).toBe('cancelled');
    expect(cancelled.data.cancellation?.deadline).toBe('2026-05-03');

    const quote = await admin.getCancellationQuote(reservationId);
    expect(quote.status).toBe(200);
  });
});
