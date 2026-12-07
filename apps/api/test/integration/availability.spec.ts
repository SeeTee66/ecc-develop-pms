import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { bootApp, shutdownApp, type TestApp } from './app';
import { ApiClient, isoDateFromNow } from './index';

describe('availability (T0, FR-02-01)', () => {
  let testApp: TestApp;
  let client: ApiClient;
  let availableRoomId: string;
  let brokenRoomId: string;

  const from = isoDateFromNow(10);
  const to = isoDateFromNow(13);

  beforeAll(async () => {
    testApp = await bootApp();
    client = new ApiClient(testApp.baseUrl);

    const tenant = await client.createTenant({
      name: 'Hotel Avail',
      timezone: 'Europe/Rome',
      adminEmail: 'admin@avail.test',
      adminPassword: 'supersecret1',
      adminName: 'Ada Admin'
    });
    expect(tenant.status).toBe(201);
    client.setToken(tenant.data.token);

    const ok = await client.createRoom({ name: 'Standard 1', baseRate: { amount: 8000, currency: 'EUR' } });
    expect(ok.status).toBe(201);
    availableRoomId = ok.data.id;

    const broken = await client.createRoom({ name: 'Standard 2', baseRate: { amount: 8000, currency: 'EUR' }, technicalState: 'out_of_service' });
    expect(broken.status).toBe(201);
    brokenRoomId = broken.data.id;
  }, 180_000);

  afterAll(async () => {
    await shutdownApp(testApp);
  }, 120_000);

  it('reports a free available room as sellable with no reason', async () => {
    const res = await client.queryAvailability(from, to);

    expect(res.status).toBe(200);
    const room = res.data.rooms.find((r) => r.roomId === availableRoomId);
    expect(room).toEqual({ roomId: availableRoomId, name: 'Standard 1', sellable: true, reason: null });
  });

  it('reports an out-of-service room as not sellable with the technical reason', async () => {
    const res = await client.queryAvailability(from, to);

    expect(res.status).toBe(200);
    const room = res.data.rooms.find((r) => r.roomId === brokenRoomId);
    expect(room).toEqual({ roomId: brokenRoomId, name: 'Standard 2', sellable: false, reason: 'out_of_service' });
  });

  it('marks a room with an overlapping confirmed reservation as booked', async () => {
    const created = await client.createReservation({ roomId: availableRoomId, checkIn: from, checkOut: to, guestName: 'Mario Rossi' });
    expect(created.status).toBe(201);

    const confirmed = await client.updateReservationState(created.data.id, { to: 'confirmed', reason: 'payment received' });
    expect(confirmed.status).toBe(200);

    const res = await client.queryAvailability(from, to);
    expect(res.status).toBe(200);

    const room = res.data.rooms.find((r) => r.roomId === availableRoomId);
    expect(room).toEqual({ roomId: availableRoomId, name: 'Standard 1', sellable: false, reason: 'booked' });
  });

  it('releases the room after cancellation', async () => {
    const list = await client.listReservations();
    expect(list.status).toBe(200);

    const reservation = list.data[0];
    expect(reservation).toBeDefined();

    const cancelled = await client.updateReservationState(reservation.id, { to: 'cancelled', reason: 'guest called' });
    expect(cancelled.status).toBe(200);

    const res = await client.queryAvailability(from, to);
    expect(res.status).toBe(200);

    const room = res.data.rooms.find((r) => r.roomId === availableRoomId);
    expect(room).toEqual({ roomId: availableRoomId, name: 'Standard 1', sellable: true, reason: null });
  });

  it('supports filtering by a single room', async () => {
    const res = await client.queryAvailability(from, to, brokenRoomId);

    expect(res.status).toBe(200);
    expect(res.data.rooms.map((r) => r.roomId)).toEqual([brokenRoomId]);
  });
});