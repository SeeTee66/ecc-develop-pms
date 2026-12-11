/**
 * Guest messaging (T3.4): staff writes to the guest's booking e-mail; the thread is
 * visible to the guest in the portal. Sandbox transport records status 'recorded',
 * never pretending a delivery happened.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { bootApp, shutdownApp, type TestApp } from './app';
import { ApiClient } from './index';

describe('guest messaging (T3.4)', () => {
  let testApp: TestApp;
  let admin: ApiClient;
  let other: ApiClient;
  let withEmail: string;
  let withoutEmail: string;
  let portalToken: string;

  beforeAll(async () => {
    testApp = await bootApp();
    admin = new ApiClient(testApp.baseUrl);
    const tenant = await admin.createTenant({
      name: 'Hotel Inbox',
      timezone: 'Europe/Rome',
      adminEmail: 'inbox@e2e.test',
      adminPassword: 'supersecret1',
      adminName: 'Inbox Admin'
    });
    admin.setToken(tenant.data.token);
    const room = await admin.createRoom({ name: 'Doppia Inbox', baseRate: { amount: 10000, currency: 'EUR' } });

    const a = await admin.createReservation({
      roomId: room.data.id,
      guestName: 'Sara Messaggi',
      guestEmail: 'sara@example.com',
      checkIn: '2026-10-01',
      checkOut: '2026-10-03'
    });
    withEmail = a.data.id;
    portalToken = a.data.portalToken!;

    const b = await admin.createReservation({ roomId: room.data.id, guestName: 'Senza Email', checkIn: '2026-10-10', checkOut: '2026-10-11' });
    withoutEmail = b.data.id;

    other = new ApiClient(testApp.baseUrl);
    const t2 = await other.createTenant({
      name: 'Hotel Inbox B',
      timezone: 'Europe/Rome',
      adminEmail: 'inbox-b@e2e.test',
      adminPassword: 'supersecret1',
      adminName: 'B Admin'
    });
    other.setToken(t2.data.token);
  }, 240_000);

  afterAll(async () => {
    await shutdownApp(testApp);
  }, 120_000);

  it('refuses to write when the booking has no e-mail', async () => {
    const res = await admin.raw('POST', `/messages/reservations/${withoutEmail}`, { body: 'Benvenuto!' });
    expect(res.status).toBe(409);
    expect(ApiClient.errorOf(res).code).toBe('NO_GUEST_EMAIL');
  });

  it('stores a staff message against the reservation (sandbox: recorded)', async () => {
    const sent = await admin.raw<{ id: string; subject: string; status: string }>('POST', `/messages/reservations/${withEmail}`, {
      subject: 'Benvenuti all\'Hotel Inbox',
      body: 'La camera sarà pronta dalle 14. Per qualunque necessità risponda a questa email.'
    });
    expect(sent.status).toBe(201);
    expect(sent.data.status).toBe('recorded');
    expect(sent.data.subject).toBe('Benvenuti all\'Hotel Inbox');

    const conversation = await admin.raw<{ guestEmail: string | null; messages: { body: string | null }[] }>(
      'GET',
      `/messages/reservations/${withEmail}`
    );
    expect(conversation.data.guestEmail).toBe('sara@example.com');
    expect(conversation.data.messages.map((m) => m.body)).toContain(
      'La camera sarà pronta dalle 14. Per qualunque necessità risponda a questa email.'
    );
  });

  it('shows the same thread in the guest portal', async () => {
    const stay = await fetch(`${testApp.baseUrl}/public/stay/${portalToken}`).then((r) => r.json()) as {
      messages: { subject: string }[];
    };
    expect(stay.messages.map((m) => m.subject)).toContain('Benvenuti all\'Hotel Inbox');
  });

  it('does not leak conversations across tenants', async () => {
    const foreign = await other.raw<unknown[]>('GET', '/messages');
    expect(foreign.data).toEqual([]);
    const conversation = await other.raw('GET', `/messages/reservations/${withEmail}`);
    expect(conversation.status).toBe(404);
  });
});
