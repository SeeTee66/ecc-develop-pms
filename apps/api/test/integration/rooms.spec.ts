import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { bootApp, shutdownApp, type TestApp } from './app';
import { ApiClient } from './index';

describe('rooms (T0)', () => {
  let testApp: TestApp;
  let client: ApiClient;
  let roomId: string;

  beforeAll(async () => {
    testApp = await bootApp();
    client = new ApiClient(testApp.baseUrl);

    const tenant = await client.createTenant({
      name: 'Hotel Rooms',
      timezone: 'Europe/Rome',
      adminEmail: 'admin@rooms.test',
      adminPassword: 'supersecret1',
      adminName: 'Ada Admin'
    });
    expect(tenant.status).toBe(201);
    client.setToken(tenant.data.token);
  }, 180_000);

  afterAll(async () => {
    await shutdownApp(testApp);
  }, 120_000);

  it('creates a room with the two default state axes', async () => {
    const res = await client.createRoom({ name: 'Deluxe 1', baseRate: { amount: 12000, currency: 'EUR' } });

    expect(res.status).toBe(201);
    expect(res.data.name).toBe('Deluxe 1');
    expect(res.data.baseRate).toEqual({ amount: 12000, currency: 'EUR' });
    expect(res.data.cleaningState).toBe('dirty'); // spec §3.2: new rooms start dirty
    expect(res.data.technicalState).toBe('available'); // and sellable

    roomId = res.data.id;
  });

  it('lists and fetches the room', async () => {
    const list = await client.listRooms();
    expect(list.status).toBe(200);
    expect(list.data.map((r) => r.id)).toContain(roomId);

    const one = await client.getRoom(roomId);
    expect(one.status).toBe(200);
    expect(one.data.name).toBe('Deluxe 1');
  });

  it('returns 404 for an unknown room', async () => {
    const res = await client.getRoom(randomUUID());

    expect(res.status).toBe(404);
    const err = ApiClient.errorOf(res);
    expect(err.code).toBe('NOT_FOUND');
  });

  it('walks the cleaning state machine forward', async () => {
    const step1 = await client.updateRoomCleaning(roomId, { to: 'in_cleaning', reason: 'housekeeping started' });
    expect(step1.status).toBe(200);

    const step2 = await client.updateRoomCleaning(roomId, { to: 'clean', reason: 'done' });
    expect(step2.status).toBe(200);

    const step3 = await client.updateRoomCleaning(roomId, { to: 'inspected', reason: 'supervisor check' });
    expect(step3.status).toBe(200);
    expect(step3.data.cleaningState).toBe('inspected');
  });

  it('rejects an invalid cleaning transition with a domain error', async () => {
    // inspected → clean is not in the machine (inspected can only go back to in_cleaning)
    const res = await client.updateRoomCleaning(roomId, { to: 'clean', reason: 'no' });

    expect(res.status).toBe(409);
    const err = ApiClient.errorOf(res);
    expect(err.code).toBe('ROOM_CLEANING_TRANSITION_FORBIDDEN');
  });

  it('sets the technical axis freely (no transition machine)', async () => {
    const out = await client.updateRoomTechnical(roomId, { to: 'out_of_service', reason: 'AC broken' });
    expect(out.status).toBe(200);
    expect(out.data.technicalState).toBe('out_of_service');

    const back = await client.updateRoomTechnical(roomId, { to: 'available', reason: 'AC fixed' });
    expect(back.status).toBe(200);
  });
});
