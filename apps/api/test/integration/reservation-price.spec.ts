/**
 * Reservation price snapshot (T1.2 — FR-05-01, spec §6.1).
 *
 * The commercial object must remember what was sold: the snapshot is captured
 * at creation, stored night by night, and never rewritten by a later rate
 * change. Immutability is enforced by database grants, so these specs check the
 * privilege too, not only the API behaviour.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { bootApp, shutdownApp, type TestApp } from './app';
import { ApiClient } from './index';
import { runAsAppWithTenant } from './setup';

const CHECK_IN = '2026-05-10';
const CHECK_OUT = '2026-05-13';

describe('reservation price snapshot (T1.2)', () => {
  let testApp: TestApp;
  let client: ApiClient;
  let tenantId: string;
  let roomId: string;
  let plainRoomId: string;
  let reservationId: string;

  async function newClient(name: string, email: string): Promise<ApiClient> {
    const c = new ApiClient(testApp.baseUrl);
    const tenant = await c.createTenant({
      name,
      timezone: 'Europe/Rome',
      adminEmail: email,
      adminPassword: 'supersecret1',
      adminName: `${name} Admin`
    });
    expect(tenant.status).toBe(201);
    c.setToken(tenant.data.token);
    return c;
  }

  beforeAll(async () => {
    testApp = await bootApp();
    client = await newClient('Hotel Snapshot', 'snapshot@e2e.test');

    const token = await client.raw<{ tenant?: { id: string } }>('GET', '/me');
    tenantId = token.data.tenant?.id as string;

    const withRate = await client.createRoom({ name: 'Doppia Lago', baseRate: { amount: 10000, currency: 'EUR' } });
    const plain = await client.createRoom({ name: 'Singola', baseRate: { amount: 7000, currency: 'EUR' } });
    expect(withRate.status).toBe(201);
    expect(plain.status).toBe(201);
    roomId = withRate.data.id;
    plainRoomId = plain.data.id;

    const plan = await client.createRatePlan({
      name: 'Maggio',
      amount: { amount: 12000, currency: 'EUR' },
      validFrom: '2026-05-01',
      validTo: '2026-05-31'
    });
    expect(plan.status).toBe(201);
  }, 240_000);

  afterAll(async () => {
    await shutdownApp(testApp);
  }, 120_000);

  it('prices the reservation at creation, night by night, from the active plan', async () => {
    const created = await client.createReservation({ roomId, guestName: 'Mario Rossi', checkIn: CHECK_IN, checkOut: CHECK_OUT });
    expect(created.status).toBe(201);
    expect(created.data.price).not.toBeNull();
    expect(created.data.price?.total.amount).toBe(36000);
    expect(created.data.price?.total.currency).toBe('EUR');
    reservationId = created.data.id;

    const price = await client.getReservationPrice(reservationId);
    expect(price.status).toBe(200);
    expect(price.data.nights.map((n) => n.date)).toEqual(['2026-05-10', '2026-05-11', '2026-05-12']);
    expect(price.data.nights.every((n) => n.amount.amount === 12000)).toBe(true);
    expect(price.data.total.amount).toBe(36000);

    const list = await client.listReservations();
    const listed = list.data.find((r) => r.id === reservationId);
    expect(listed?.price?.total.amount).toBe(36000);
  });

  it('does not rewrite an existing snapshot when rates change afterwards', async () => {
    const newPlan = await client.createRatePlan({
      name: 'Maggio rivalutato',
      amount: { amount: 50000, currency: 'EUR' },
      validFrom: '2026-05-01',
      validTo: '2026-05-31',
      priority: 10
    });
    expect(newPlan.status).toBe(201);

    // A new reservation sees the new price…
    const fresh = await client.createReservation({
      roomId,
      guestName: 'Luisa Bianchi',
      checkIn: '2026-05-20',
      checkOut: '2026-05-21'
    });
    expect(fresh.status).toBe(201);
    expect(fresh.data.price?.total.amount).toBe(50000);

    // …while the already-sold one keeps the price it was sold at.
    const original = await client.getReservationPrice(reservationId);
    expect(original.data.nights.every((n) => n.amount.amount === 12000)).toBe(true);
    expect(original.data.total.amount).toBe(36000);
  });

  it('falls back to the room base rate when no plan applies', async () => {
    const created = await client.createReservation({
      roomId: plainRoomId,
      guestName: 'Anna Verdi',
      checkIn: '2026-09-01',
      checkOut: '2026-09-03'
    });
    expect(created.status).toBe(201);
    expect(created.data.price?.total.amount).toBe(14000);

    const price = await client.getReservationPrice(created.data.id);
    expect(price.data.nights.every((n) => n.planId === null)).toBe(true);
  });

  it('keeps the snapshot readable after cancellation', async () => {
    const cancelled = await client.updateReservationState(reservationId, { to: 'cancelled', reason: 'ospite non conferma' });
    expect(cancelled.status).toBe(200);
    expect(cancelled.data.price?.total.amount).toBe(36000);

    const price = await client.getReservationPrice(reservationId);
    expect(price.status).toBe(200);
    expect(price.data.total.amount).toBe(36000);
  });

  it('enforces immutability with grants, not only application code', async () => {
    await expect(runAsAppWithTenant('UPDATE reservation_rate_nights SET amount_minor = 1', tenantId)).rejects.toThrow(
      /permission denied/i
    );
    await expect(runAsAppWithTenant('DELETE FROM reservation_rate_nights', tenantId)).rejects.toThrow(/permission denied/i);

    const price = await client.getReservationPrice(reservationId);
    expect(price.data.nights.every((n) => n.amount.amount === 12000)).toBe(true);
  });

  it('does not expose another tenant\'s price snapshot', async () => {
    const other = await newClient('Hotel Snapshot B', 'snapshot-b@e2e.test');
    const price = await other.getReservationPrice(reservationId);
    expect(price.status).toBe(404);
  });
});
