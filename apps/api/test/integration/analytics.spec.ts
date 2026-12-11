/**
 * Commercial KPIs (T2.6): occupancy, ADR, RevPAR computed from the immutable
 * per-night price snapshot. Cancelled bookings and out-of-service rooms must not
 * inflate or deflate the denominators.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { bootApp, shutdownApp, type TestApp } from './app';
import { ApiClient } from './index';

describe('analytics KPIs (T2.6)', () => {
  let testApp: TestApp;
  let admin: ApiClient;
  let other: ApiClient;
  let roomId: string;

  beforeAll(async () => {
    testApp = await bootApp();
    admin = new ApiClient(testApp.baseUrl);
    const tenant = await admin.createTenant({
      name: 'Hotel Analytics',
      timezone: 'Europe/Rome',
      adminEmail: 'analytics@e2e.test',
      adminPassword: 'supersecret1',
      adminName: 'Analytics Admin'
    });
    admin.setToken(tenant.data.token);

    const room = await admin.createRoom({ name: 'Doppia KPI', baseRate: { amount: 10000, currency: 'EUR' } });
    roomId = room.data.id;

    const reservation = await admin.createReservation({ roomId, guestName: 'Cliente KPI', checkIn: '2026-05-10', checkOut: '2026-05-12' });
    expect(reservation.status).toBe(201);

    other = new ApiClient(testApp.baseUrl);
    const t2 = await other.createTenant({
      name: 'Hotel Analytics B',
      timezone: 'Europe/Rome',
      adminEmail: 'analytics-b@e2e.test',
      adminPassword: 'supersecret1',
      adminName: 'B Admin'
    });
    other.setToken(t2.data.token);
  }, 240_000);

  afterAll(async () => {
    await shutdownApp(testApp);
  }, 120_000);

  it('computes occupancy, ADR and RevPAR from the sold nights', async () => {
    const kpis = await admin.getAnalytics('2026-05-10', '2026-05-13');
    expect(kpis.status).toBe(200);

    expect(kpis.data.rooms).toBe(1);
    expect(kpis.data.availableNights).toBe(3); // 1 room × 3 days
    expect(kpis.data.soldNights).toBe(2);
    expect(kpis.data.revenue.amount).toBe(20000);
    expect(kpis.data.occupancy).toBeCloseTo(2 / 3, 5);
    expect(kpis.data.adr.amount).toBe(10000); // 200,00 € per sold night
    expect(kpis.data.revpar.amount).toBe(6667); // 200,00 € / 3 available nights
    expect(kpis.data.byDay).toHaveLength(3);
    expect(kpis.data.byDay.find((d) => d.date === '2026-05-11')?.soldNights).toBe(1);
  });

  it('ignores cancelled bookings', async () => {
    const extra = await admin.createReservation({ roomId, guestName: 'Cliente Annullato', checkIn: '2026-05-20', checkOut: '2026-05-21' });
    await admin.updateReservationState(extra.data.id, { to: 'cancelled', reason: 'ripensamento' });

    const kpis = await admin.getAnalytics('2026-05-20', '2026-05-21');
    expect(kpis.data.soldNights).toBe(0);
    expect(kpis.data.revenue.amount).toBe(0);
    expect(kpis.data.occupancy).toBe(0);
    expect(kpis.data.adr.amount).toBe(0);
  });

  it('reports on-the-books numbers and recent pickup', async () => {
    const pace = await admin.getPace('2026-05-10', '2026-05-13', 7);
    expect(pace.status).toBe(200);
    expect(pace.data.onBooks.soldNights).toBe(2);
    expect(pace.data.onBooks.availableNights).toBe(3);
    expect(pace.data.onBooks.revenue.amount).toBe(20000);

    // The reservation was created in this test run, so it is pickup of the last 7 days.
    expect(pace.data.pickup.reservations).toBe(1);
    expect(pace.data.pickup.roomNights).toBe(2);
    expect(pace.data.pickup.revenue.amount).toBe(20000);
    expect(pace.data.byDay).toHaveLength(3);

    const invalid = await admin.getPace('2026-05-10', '2026-05-13', 400);
    expect(invalid.status).toBe(422);
  });

  it('keeps tenants apart', async () => {
    const foreign = await other.getAnalytics('2026-05-10', '2026-05-13');
    expect(foreign.status).toBe(200);
    expect(foreign.data.rooms).toBe(0);
    expect(foreign.data.soldNights).toBe(0);
    expect(foreign.data.occupancy).toBe(0);
  });
});
