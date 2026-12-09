/**
 * Public booking engine (T2.1 — FR-09): anonymous availability, bounded holds,
 * idempotent bookings. The hold freezes the quote, so a rate change between hold
 * and booking cannot rewrite the price the guest was shown.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { bootApp, shutdownApp, type TestApp } from './app';
import { ApiClient } from './index';
import { runAsSuperuser } from './setup';

const NO_AUTH: Record<string, string> = { 'content-type': 'application/json' };

async function get<T>(url: string): Promise<{ status: number; data: T }> {
  const res = await fetch(url);
  const text = await res.text();
  return { status: res.status, data: (text ? JSON.parse(text) : undefined) as T };
}

async function post<T>(url: string, body: unknown, headers: Record<string, string> = NO_AUTH): Promise<{ status: number; data: T }> {
  const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, data: (text ? JSON.parse(text) : undefined) as T };
}

describe('public booking engine (FR-09)', () => {
  let testApp: TestApp;
  let admin: ApiClient;
  let slug: string;
  let roomId: string;
  let otherSlug: string;

  beforeAll(async () => {
    testApp = await bootApp();

    admin = new ApiClient(testApp.baseUrl);
    const tenant = await admin.createTenant({
      name: 'Hotel Bellavista Lago',
      timezone: 'Europe/Rome',
      adminEmail: 'booking@e2e.test',
      adminPassword: 'supersecret1',
      adminName: 'Booking Admin'
    });
    expect(tenant.status).toBe(201);
    admin.setToken(tenant.data.token);
    slug = tenant.data.slug;
    expect(slug).toBe('hotel-bellavista-lago');

    const room = await admin.createRoom({ name: 'Doppia Vista', baseRate: { amount: 10000, currency: 'EUR' } });
    expect(room.status).toBe(201);
    roomId = room.data.id;

    const other = new ApiClient(testApp.baseUrl);
    const t2 = await other.createTenant({
      name: 'Hotel Bellavista Lago',
      timezone: 'Europe/Rome',
      adminEmail: 'booking2@e2e.test',
      adminPassword: 'supersecret1',
      adminName: 'Other Admin'
    });
    otherSlug = t2.data.slug;
    expect(otherSlug).not.toBe(slug); // collision resolved without breaking the URL
  }, 240_000);

  afterAll(async () => {
    await shutdownApp(testApp);
  }, 120_000);

  it('resolves the property by slug and quotes a free room', async () => {
    const hotel = await get<{ name: string; currency: string }>(`${testApp.baseUrl}/public/hotels/${slug}`);
    expect(hotel.status).toBe(200);
    expect(hotel.data.name).toBe('Hotel Bellavista Lago');
    expect(hotel.data.currency).toBe('EUR');

    const missing = await get(`${testApp.baseUrl}/public/hotels/does-not-exist`);
    expect(missing.status).toBe(404);

    const availability = await get<{ rooms: { roomId: string; available: boolean; total: { amount: number } | null }[] }>(
      `${testApp.baseUrl}/public/hotels/${slug}/availability?from=2026-05-10&to=2026-05-12`
    );
    expect(availability.status).toBe(200);
    const room = availability.data.rooms.find((r) => r.roomId === roomId);
    expect(room?.available).toBe(true);
    expect(room?.total?.amount).toBe(20000);
  });

  it('holds inventory: anonymous and staff paths both see the room as held', async () => {
    const hold = await post<{ token: string; total: { amount: number } }>(`${testApp.baseUrl}/public/hotels/${slug}/holds`, {
      roomId,
      checkIn: '2026-05-10',
      checkOut: '2026-05-12',
      guestName: 'Giulia Ospite',
      guestEmail: 'Giulia@Example.com'
    });
    expect(hold.status).toBe(201);
    expect(hold.data.total.amount).toBe(20000);
    expect(hold.data.token.length).toBeGreaterThan(10);

    const availability = await get<{ rooms: { roomId: string; available: boolean; reason: string | null }[] }>(
      `${testApp.baseUrl}/public/hotels/${slug}/availability?from=2026-05-10&to=2026-05-12`
    );
    const held = availability.data.rooms.find((r) => r.roomId === roomId);
    expect(held?.available).toBe(false);
    expect(held?.reason).toBe('held');

    const staffAvailability = await admin.raw<{ rooms: { roomId: string; sellable: boolean; reason: string | null }[] }>(
      'GET',
      '/availability?from=2026-05-10&to=2026-05-12'
    );
    expect(staffAvailability.data.rooms.find((r) => r.roomId === roomId)?.reason).toBe('held');

    const staffCreate = await admin.createReservation({ roomId, guestName: 'Reception', checkIn: '2026-05-10', checkOut: '2026-05-11' });
    expect(staffCreate.status).toBe(409);
    expect(ApiClient.errorOf(staffCreate).code).toBe('ROOM_HELD');

    // Second hold on the same room/dates must be refused.
    const second = await post<{ code: string }>(`${testApp.baseUrl}/public/hotels/${slug}/holds`, {
      roomId,
      checkIn: '2026-05-11',
      checkOut: '2026-05-12',
      guestName: 'Altro Ospite',
      guestEmail: 'altro@example.com'
    });
    expect(second.status).toBe(409);
    expect(second.data.code).toBe('ROOM_HELD');
  });

  it('books idempotently, consumes the hold and freezes the quoted price', async () => {
    const hold = await post<{ token: string }>(`${testApp.baseUrl}/public/hotels/${slug}/holds`, {
      roomId,
      checkIn: '2026-06-01',
      checkOut: '2026-06-03',
      guestName: 'Marco Prenota',
      guestEmail: 'marco@example.com'
    });
    expect(hold.status).toBe(201);

    // Rates change while the guest is on the payment step.
    const repriced = await admin.createRatePlan({
      name: 'Giugno caro',
      amount: { amount: 90000, currency: 'EUR' },
      validFrom: '2026-06-01',
      validTo: '2026-06-30',
      priority: 10
    });
    expect(repriced.status).toBe(201);

    const key = 'idem-6f1c2d9a-booking';
    const booked = await post<{ reservationId: string; state: string; total: { amount: number } }>(
      `${testApp.baseUrl}/public/hotels/${slug}/bookings`,
      { holdToken: hold.data.token },
      { 'content-type': 'application/json', 'idempotency-key': key }
    );
    expect(booked.status).toBe(201);
    expect(booked.data.state).toBe('provisional');
    expect(booked.data.total.amount).toBe(20000); // the price quoted at hold time

    const price = await admin.getReservationPrice(booked.data.reservationId);
    expect(price.status).toBe(200);
    expect(price.data.nights.every((n) => n.amount.amount === 10000)).toBe(true);

    // Retry with the same key returns the same reservation, not a second one.
    const retry = await post<{ reservationId: string }>(
      `${testApp.baseUrl}/public/hotels/${slug}/bookings`,
      { holdToken: hold.data.token },
      { 'content-type': 'application/json', 'idempotency-key': key }
    );
    expect(retry.status).toBe(201);
    expect(retry.data.reservationId).toBe(booked.data.reservationId);

    const reservations = await admin.listReservations();
    expect(reservations.data.filter((r) => r.guestName === 'Marco Prenota')).toHaveLength(1);

    // The consumed hold cannot be used again.
    const reuse = await post<{ code: string }>(
      `${testApp.baseUrl}/public/hotels/${slug}/bookings`,
      { holdToken: hold.data.token },
      { 'content-type': 'application/json', 'idempotency-key': 'another-key-1234' }
    );
    expect(reuse.status).toBe(409);
    expect(reuse.data.code).toBe('HOLD_NOT_ACTIVE');
  });

  it('frees inventory when a hold expires, and refuses to book it', async () => {
    const hold = await post<{ token: string }>(`${testApp.baseUrl}/public/hotels/${slug}/holds`, {
      roomId,
      checkIn: '2026-07-01',
      checkOut: '2026-07-02',
      guestName: 'Hold Scaduto',
      guestEmail: 'scaduto@example.com'
    });
    expect(hold.status).toBe(201);

    await runAsSuperuser(`update booking_holds set expires_at = now() - interval '1 minute' where token = '${hold.data.token}'`);

    const availability = await get<{ rooms: { roomId: string; available: boolean }[] }>(
      `${testApp.baseUrl}/public/hotels/${slug}/availability?from=2026-07-01&to=2026-07-02`
    );
    expect(availability.data.rooms.find((r) => r.roomId === roomId)?.available).toBe(true);

    const late = await post<{ code: string }>(
      `${testApp.baseUrl}/public/hotels/${slug}/bookings`,
      { holdToken: hold.data.token },
      { 'content-type': 'application/json', 'idempotency-key': 'late-hold-key-1' }
    );
    expect(late.status).toBe(409);
    expect(late.data.code).toBe('HOLD_EXPIRED');
  });

  it('requires an idempotency key and rejects a foreign hold token', async () => {
    const noKey = await post(`${testApp.baseUrl}/public/hotels/${slug}/bookings`, { holdToken: 'whatever-token' });
    expect(noKey.status).toBe(422);

    const hold = await post<{ token: string }>(`${testApp.baseUrl}/public/hotels/${slug}/holds`, {
      roomId,
      checkIn: '2026-08-01',
      checkOut: '2026-08-02',
      guestName: 'Cross Tenant',
      guestEmail: 'cross@example.com'
    });
    expect(hold.status).toBe(201);

    const foreign = await post<{ code: string }>(
      `${testApp.baseUrl}/public/hotels/${otherSlug}/bookings`,
      { holdToken: hold.data.token },
      { 'content-type': 'application/json', 'idempotency-key': 'cross-tenant-key-1' }
    );
    expect(foreign.status).toBe(404);
  });
});
