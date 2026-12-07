import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { bootApp, shutdownApp, type TestApp } from './app';
import { ApiClient, isoDateFromNow } from './index';

describe('reservations (T0)', () => {
  let testApp: TestApp;
  let client: ApiClient;
  let roomId: string;

  const checkIn = isoDateFromNow(10);
  const checkOut = isoDateFromNow(13); // 3 nights

  beforeAll(async () => {
    testApp = await bootApp();
    client = new ApiClient(testApp.baseUrl);

    const tenant = await client.createTenant({
      name: 'Hotel Res',
      timezone: 'Europe/Rome',
      adminEmail: 'admin@res.test',
      adminPassword: 'supersecret1',
      adminName: 'Ada Admin'
    });
    expect(tenant.status).toBe(201);
    client.setToken(tenant.data.token);

    const room = await client.createRoom({ name: 'Standard 1', baseRate: { amount: 8000, currency: 'EUR' } });
    expect(room.status).toBe(201);
    roomId = room.data.id;
  }, 180_000);

  afterAll(async () => {
    await shutdownApp(testApp);
  }, 120_000);

  it('creates a provisional reservation', async () => {
    const res = await client.createReservation({ roomId, checkIn, checkOut, guestName: 'Mario Rossi' });

    expect(res.status).toBe(201);
    expect(res.data.state).toBe('provisional');
  });

  it('rejects an overlapping double booking on the same room', async () => {
    const res = await client.createReservation({ roomId, checkIn: isoDateFromNow(11), checkOut: isoDateFromNow(14), guestName: 'Giulia Bianchi' });

    expect(res.status).toBe(409);
    const err = ApiClient.errorOf(res);
    expect(err.code).toBe('ROOM_UNAVAILABLE');
  });

  it('allows adjacent bookings (checkOut == other checkIn)', async () => {
    const res = await client.createReservation({ roomId, checkIn: checkOut, checkOut: isoDateFromNow(16), guestName: 'Paolo Verdi' });

    expect(res.status).toBe(201);
  });

  it('rejects inverted dates with a validation error', async () => {
    const res = await client.createReservation({ roomId, checkIn: isoDateFromNow(20), checkOut: isoDateFromNow(19), guestName: 'X' });

    expect(res.status).toBe(422);
    const err = ApiClient.errorOf(res);
    expect(err.code).toBe('VALIDATION');
  });

  it('confirms a provisional reservation', async () => {
    const list = await client.listReservations();
    expect(list.status).toBe(200);

    const provisional = list.data.find((r) => r.state === 'provisional');
    expect(provisional).toBeDefined();

    const res = await client.updateReservationState(provisional!.id, { to: 'confirmed', reason: 'payment received' });
    expect(res.status).toBe(200);
    expect(res.data.state).toBe('confirmed');
  });

  it('rejects an invalid transition (provisional → completed)', async () => {
    const created = await client.createReservation({ roomId, checkIn: isoDateFromNow(30), checkOut: isoDateFromNow(31), guestName: 'Late Guest' });
    expect(created.status).toBe(201);

    const res = await client.updateReservationState(created.data.id, { to: 'completed', reason: 'impossible' });

    expect(res.status).toBe(409);
    const err = ApiClient.errorOf(res);
    expect(err.code).toBe('RESERVATION_TRANSITION_FORBIDDEN');
  });

  it('releases the room on cancellation', async () => {
    const list = await client.listReservations();
    expect(list.status).toBe(200);

    const first = list.data.find((r) => r.checkIn === checkIn); // the one from test 1 (now confirmed)
    expect(first).toBeDefined();

    const cancelled = await client.updateReservationState(first!.id, { to: 'cancelled', reason: 'guest called' });
    expect(cancelled.status).toBe(200);

    // the same dates are bookable again
    const res = await client.createReservation({ roomId, checkIn, checkOut, guestName: 'New Guest' });
    expect(res.status).toBe(201);
  });
});