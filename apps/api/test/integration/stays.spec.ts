import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { bootApp, shutdownApp, type TestApp } from './app';
import { ApiClient, isoDateFromNow } from './index';

describe('stays (T0)', () => {
  let testApp: TestApp;
  let client: ApiClient;
  let roomId: string;
  let confirmedReservationId: string;

  const checkIn = isoDateFromNow(10);
  const checkOut = isoDateFromNow(13);

  beforeAll(async () => {
    testApp = await bootApp();
    client = new ApiClient(testApp.baseUrl);

    const tenant = await client.createTenant({
      name: 'Hotel Stays',
      timezone: 'Europe/Rome',
      adminEmail: 'admin@stays.test',
      adminPassword: 'supersecret1',
      adminName: 'Ada Admin'
    });
    expect(tenant.status).toBe(201);
    client.setToken(tenant.data.token);

    const room = await client.createRoom({ name: 'Suite 1', baseRate: { amount: 20000, currency: 'EUR' } });
    expect(room.status).toBe(201);
    roomId = room.data.id;

    const reservation = await client.createReservation({ roomId, checkIn, checkOut, guestName: 'Mario Rossi' });
    expect(reservation.status).toBe(201);

    const confirmed = await client.updateReservationState(reservation.data.id, { to: 'confirmed', reason: 'payment received' });
    expect(confirmed.status).toBe(200);
    confirmedReservationId = confirmed.data.id;
  }, 180_000);

  afterAll(async () => {
    await shutdownApp(testApp);
  }, 120_000);

  it('refuses to open a stay from an unconfirmed reservation', async () => {
    const provisional = await client.createReservation({ roomId, checkIn: isoDateFromNow(20), checkOut: isoDateFromNow(21), guestName: 'Pending Guest' });
    expect(provisional.status).toBe(201);

    const res = await client.createStay({ reservationId: provisional.data.id });

    expect(res.status).toBe(409);
    const err = ApiClient.errorOf(res);
    expect(err.code).toBe('RESERVATION_NOT_CONFIRMED');
  });

  it('opens a stay from a confirmed reservation', async () => {
    const res = await client.createStay({ reservationId: confirmedReservationId });

    expect(res.status).toBe(201);
    expect(res.data.state).toBe('awaiting'); // spec §3.2: awaiting → in_house → finished
    expect(res.data.reservationId).toBe(confirmedReservationId);
  });

  it('refuses a second stay for the same reservation', async () => {
    const res = await client.createStay({ reservationId: confirmedReservationId });

    expect(res.status).toBe(409);
    const err = ApiClient.errorOf(res);
    expect(err.code).toBe('STAY_EXISTS');
  });

  it('checks the guest in and out', async () => {
    const stays = await client.listStays();
    expect(stays.status).toBe(200);

    const stay = stays.data[0];
    expect(stay).toBeDefined();

    const inHouse = await client.updateStayState(stay.id, { to: 'in_house', reason: 'guest arrived' });
    expect(inHouse.status).toBe(200);

    const finished = await client.updateStayState(stay.id, { to: 'finished', reason: 'guest left' });
    expect(finished.status).toBe(200);
    expect(finished.data.state).toBe('finished');
  });

  it('rejects an invalid stay transition (awaiting → finished)', async () => {
    const reservation = await client.createReservation({ roomId, checkIn: isoDateFromNow(30), checkOut: isoDateFromNow(31), guestName: 'Second Guest' });
    expect(reservation.status).toBe(201);

    const confirmed = await client.updateReservationState(reservation.data.id, { to: 'confirmed', reason: 'payment received' });
    expect(confirmed.status).toBe(200);

    const stay = await client.createStay({ reservationId: confirmed.data.id });
    expect(stay.status).toBe(201);

    const res = await client.updateStayState(stay.data.id, { to: 'finished', reason: 'skipped check-in' });

    expect(res.status).toBe(409);
    const err = ApiClient.errorOf(res);
    expect(err.code).toBe('STAY_TRANSITION_FORBIDDEN');
  });
});