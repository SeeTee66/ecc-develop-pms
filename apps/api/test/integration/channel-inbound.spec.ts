/**
 * Inbound channel reservations (T2.2c): a partner posts with its own reference;
 * replays are recognised, date changes under the same reference are refused, and
 * a cancellation upstream cancels here by reference.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { bootApp, shutdownApp, type TestApp } from './app';
import { ApiClient } from './index';

describe('channel inbound reservations', () => {
  let testApp: TestApp;
  let admin: ApiClient;
  let apiKey: string;
  let roomId: string;

  beforeAll(async () => {
    testApp = await bootApp();
    admin = new ApiClient(testApp.baseUrl);
    const tenant = await admin.createTenant({
      name: 'Hotel Canali',
      timezone: 'Europe/Rome',
      adminEmail: 'channels-admin@e2e.test',
      adminPassword: 'supersecret1',
      adminName: 'Channels Admin'
    });
    admin.setToken(tenant.data.token);
    const room = await admin.createRoom({ name: '201', baseRate: { amount: 12000, currency: 'EUR' } });
    roomId = room.data.id;
    const key = await admin.createApiKey({ name: 'Booking partner', scopes: ['reservations:write', 'reservations:read', 'availability:read', 'rooms:read'] });
    apiKey = key.data.key;
  }, 240_000);

  afterAll(async () => {
    await shutdownApp(testApp);
  }, 120_000);

  it('creates a booking from a partner reference and replays it idempotently', async () => {
    const body = {
      source: 'booking' as const,
      externalRef: 'BDC-99881',
      roomId,
      checkIn: '2027-05-10',
      checkOut: '2027-05-12',
      guestName: 'Mario Bianchi',
      guestEmail: 'mario@example.test'
    };

    const created = await admin.withApiKey<{ created: boolean; reservation: { id: string; externalRef: string; total: { amount: number } } }>(
      'POST',
      '/v1/channel/reservations',
      apiKey,
      body
    );
    expect(created.status).toBe(201);
    expect(created.data.created).toBe(true);
    expect(created.data.reservation.externalRef).toBe('BDC-99881');
    expect(created.data.reservation.total.amount).toBeGreaterThan(0);

    const replay = await admin.withApiKey<{ created: boolean; reservation: { id: string } }>('POST', '/v1/channel/reservations', apiKey, body);
    expect(replay.status).toBe(201);
    expect(replay.data.created).toBe(false);
    expect(replay.data.reservation.id).toBe(created.data.reservation.id);
  });

  it('refuses date changes under an existing reference', async () => {
    const changed = await admin.withApiKey('POST', '/v1/channel/reservations', apiKey, {
      source: 'booking',
      externalRef: 'BDC-99881',
      roomId,
      checkIn: '2027-05-11',
      checkOut: '2027-05-13',
      guestName: 'Mario Bianchi'
    });
    expect(changed.status).toBe(409);
    expect(ApiClient.errorOf(changed).code).toBe('CHANNEL_RESERVATION_IMMUTABLE');
  });

  it('refuses a second booking that overlaps an occupied room', async () => {
    const overlap = await admin.withApiKey('POST', '/v1/channel/reservations', apiKey, {
      source: 'expedia',
      externalRef: 'EXP-1002',
      roomId,
      checkIn: '2027-05-11',
      checkOut: '2027-05-13',
      guestName: 'Anna Verdi'
    });
    expect(overlap.status).toBe(409);
    expect(ApiClient.errorOf(overlap).code).toBe('ROOM_UNAVAILABLE');
  });

  it('cancels by channel reference and reports it as cancelled afterwards', async () => {
    const cancelled = await admin.withApiKey<{ reservation: { state: string } }>('POST', '/v1/channel/reservations/cancel', apiKey, {
      source: 'booking',
      externalRef: 'BDC-99881',
      reason: 'client cancelled on OTA'
    });
    expect(cancelled.status).toBe(201);
    expect(cancelled.data.reservation.state).toBe('cancelled');

    const again = await admin.withApiKey<{ reservation: { state: string } }>('POST', '/v1/channel/reservations/cancel', apiKey, {
      source: 'booking',
      externalRef: 'BDC-99881',
      reason: 'duplicate cancel'
    });
    expect(again.status).toBe(201);
    expect(again.data.reservation.state).toBe('cancelled');

    const unknown = await admin.withApiKey('POST', '/v1/channel/reservations/cancel', apiKey, {
      source: 'booking',
      externalRef: 'NOPE',
      reason: 'x'
    });
    expect(unknown.status).toBe(404);
  });
});
