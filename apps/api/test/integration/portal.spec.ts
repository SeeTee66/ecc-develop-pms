/**
 * Guest portal (T3.3, FR-13): anonymous, tokenised access to one reservation.
 * The token is the only credential; unknown or malformed tokens are 404 and the
 * portal never exposes more than the booking itself.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { bootApp, shutdownApp, type TestApp } from './app';
import { ApiClient } from './index';

const NO_AUTH: Record<string, string> = { 'content-type': 'application/json' };

async function call<T>(
  method: string,
  url: string,
  body?: unknown,
  extraHeaders: Record<string, string> = {}
): Promise<{ status: number; data: T }> {
  const res = await fetch(url, {
    method,
    headers: { ...NO_AUTH, ...extraHeaders },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await res.text();
  return { status: res.status, data: (text ? JSON.parse(text) : undefined) as T };
}

interface PortalStay {
  hotelName: string;
  guestName: string;
  roomName: string;
  checkIn: string;
  checkOut: string;
  state: string;
  arrivalTime: string | null;
  notes: string | null;
  requests: { id: string; kind: string; status: string }[];
}

describe('guest portal (T3.3)', () => {
  let testApp: TestApp;
  let admin: ApiClient;
  let slug: string;
  let token: string;

  beforeAll(async () => {
    testApp = await bootApp();
    admin = new ApiClient(testApp.baseUrl);
    const tenant = await admin.createTenant({
      name: 'Hotel Portal',
      timezone: 'Europe/Rome',
      adminEmail: 'portal@e2e.test',
      adminPassword: 'supersecret1',
      adminName: 'Portal Admin'
    });
    admin.setToken(tenant.data.token);
    slug = tenant.data.slug;

    const room = await admin.createRoom({ name: 'Doppia Portal', baseRate: { amount: 10000, currency: 'EUR' } });
    const hold = await call<{ token: string }>('POST', `${testApp.baseUrl}/public/hotels/${slug}/holds`, {
      roomId: room.data.id,
      checkIn: '2026-09-10',
      checkOut: '2026-09-12',
      guestName: 'Piero Portale',
      guestEmail: 'piero@example.com'
    });
    expect(hold.status).toBe(201);

    const booked = await call<{ portalToken: string }>(
      'POST',
      `${testApp.baseUrl}/public/hotels/${slug}/bookings`,
      { holdToken: hold.data.token, guestEmail: 'piero@example.com' },
      { 'idempotency-key': 'portal-key-0001' }
    );
    expect(booked.status).toBe(201);
    token = booked.data.portalToken;
    expect(token).toMatch(/^[0-9a-f-]{36}$/);
  }, 240_000);

  afterAll(async () => {
    await shutdownApp(testApp);
  }, 120_000);

  it('opens the stay with the token and hides unknown or malformed tokens', async () => {
    const stay = await call<PortalStay>('GET', `${testApp.baseUrl}/public/stay/${token}`);
    expect(stay.status).toBe(200);
    expect(stay.data.hotelName).toBe('Hotel Portal');
    expect(stay.data.roomName).toBe('Doppia Portal');
    expect(stay.data.guestName).toBe('Piero'); // first name only
    expect(stay.data.arrivalTime).toBeNull();

    const unknown = await call('GET', `${testApp.baseUrl}/public/stay/00000000-0000-4000-8000-000000000000`);
    expect(unknown.status).toBe(404);
    const malformed = await call('GET', `${testApp.baseUrl}/public/stay/not-a-token`);
    expect(malformed.status).toBe(404);
  });

  it('stores the declared arrival time and rejects an invalid format', async () => {
    const saved = await call<PortalStay>('POST', `${testApp.baseUrl}/public/stay/${token}/preferences`, {
      arrivalTime: '21:30',
      notes: 'Arriviamo con il treno delle 21'
    });
    expect(saved.status).toBe(201);
    expect(saved.data.arrivalTime).toBe('21:30');
    expect(saved.data.notes).toContain('treno');

    const invalid = await call('POST', `${testApp.baseUrl}/public/stay/${token}/preferences`, { arrivalTime: '9pm' });
    expect(invalid.status).toBe(422);
  });

  it('raises a pre-stay request that reception sees and resolves once', async () => {
    const request = await call<{ id: string; status: string; kind: string }>('POST', `${testApp.baseUrl}/public/stay/${token}/requests`, {
      kind: 'crib',
      note: 'Culla per bimbo di 1 anno'
    });
    expect(request.status).toBe(201);
    expect(request.data.status).toBe('open');
    expect(request.data.kind).toBe('crib');

    const open = await admin.raw<{ id: string; reservationId: string; kind: string }[]>('GET', '/requests');
    expect(open.status).toBe(200);
    expect(open.data.some((r) => r.id === request.data.id)).toBe(true);

    const resolved = await admin.raw<{ status: string }>('PATCH', `/requests/${request.data.id}`, { status: 'done' });
    expect(resolved.status).toBe(200);
    expect(resolved.data.status).toBe('done');

    const again = await admin.raw('PATCH', `/requests/${request.data.id}`, { status: 'declined' });
    expect(again.status).toBe(409);
    expect(ApiClient.errorOf(again).code).toBe('REQUEST_CLOSED');

    const stay = await call<PortalStay>('GET', `${testApp.baseUrl}/public/stay/${token}`);
    expect(stay.data.requests[0]?.status).toBe('done');
  });

  it('closes preferences once the stay is over', async () => {
    // Cancelling the reservation closes the portal for changes.
    const reservations = await admin.raw<{ id: string; guestName: string }[]>('GET', '/reservations');
    const mine = reservations.data.find((r) => r.guestName === 'Piero Portale');
    expect(mine).toBeDefined();
    await admin.updateReservationState(mine!.id, { to: 'cancelled', reason: 'rinuncia ospite' });

    const blocked = await call('POST', `${testApp.baseUrl}/public/stay/${token}/preferences`, { arrivalTime: '10:00' });
    expect(blocked.status).toBe(409);
  });
});
