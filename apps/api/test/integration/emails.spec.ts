/**
 * Transactional email (T2.7, DEC-03c: Resend). Default provider is the sandbox:
 * it logs status 'recorded' with a deterministic reference and never claims a
 * delivery. The Resend adapter exists behind EMAIL_PROVIDER=resend but is NOT RUN.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { bootApp, shutdownApp, type TestApp } from './app';
import { ApiClient } from './index';

const NO_AUTH: Record<string, string> = { 'content-type': 'application/json' };

async function post<T>(url: string, body: unknown, headers: Record<string, string> = NO_AUTH): Promise<{ status: number; data: T }> {
  const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, data: (text ? JSON.parse(text) : undefined) as T };
}

interface EmailRow {
  kind: string;
  recipient: string;
  subject: string;
  provider: string;
  status: string;
}

describe('transactional email (T2.7)', () => {
  let testApp: TestApp;
  let admin: ApiClient;
  let other: ApiClient;
  let slug: string;
  let roomId: string;

  beforeAll(async () => {
    testApp = await bootApp();
    admin = new ApiClient(testApp.baseUrl);
    const tenant = await admin.createTenant({
      name: 'Hotel Posta',
      timezone: 'Europe/Rome',
      adminEmail: 'mail@e2e.test',
      adminPassword: 'supersecret1',
      adminName: 'Mail Admin'
    });
    admin.setToken(tenant.data.token);
    slug = tenant.data.slug;

    const room = await admin.createRoom({ name: 'Doppia Posta', baseRate: { amount: 10000, currency: 'EUR' } });
    roomId = room.data.id;

    other = new ApiClient(testApp.baseUrl);
    const t2 = await other.createTenant({
      name: 'Hotel Posta B',
      timezone: 'Europe/Rome',
      adminEmail: 'mail-b@e2e.test',
      adminPassword: 'supersecret1',
      adminName: 'B Admin'
    });
    other.setToken(t2.data.token);
  }, 240_000);

  afterAll(async () => {
    await shutdownApp(testApp);
  }, 120_000);

  it('records a confirmation email when a guest books', async () => {
    const hold = await post<{ token: string }>(`${testApp.baseUrl}/public/hotels/${slug}/holds`, {
      roomId,
      checkIn: '2026-07-01',
      checkOut: '2026-07-03',
      guestName: 'Anna Email',
      guestEmail: 'anna@example.com'
    });
    expect(hold.status).toBe(201);

    const booked = await post<{ reservationId: string }>(`${testApp.baseUrl}/public/hotels/${slug}/bookings`, {
      holdToken: hold.data.token,
      guestEmail: 'anna@example.com'
    }, { ...NO_AUTH, 'idempotency-key': 'mail-key-0001' });
    expect(booked.status).toBe(201);

    const emails = await admin.raw<EmailRow[]>('GET', '/emails');
    expect(emails.status).toBe(200);
    expect(emails.data).toHaveLength(1);
    expect(emails.data[0]).toMatchObject({
      kind: 'booking_confirmation',
      recipient: 'anna@example.com',
      provider: 'sandbox',
      status: 'recorded'
    });
    expect(emails.data[0]?.subject).toContain('Prenotazione confermata');
  });

  it('does not email twice when the same booking is retried', async () => {
    const replay = await post<{ reservationId: string }>(`${testApp.baseUrl}/public/hotels/${slug}/bookings`, {
      holdToken: 'irrelevant-on-replay',
      guestEmail: 'anna@example.com'
    }, { ...NO_AUTH, 'idempotency-key': 'mail-key-0001' });
    expect(replay.status).toBe(201);

    const emails = await admin.raw<EmailRow[]>('GET', '/emails');
    expect(emails.data).toHaveLength(1);
  });

  it('keeps the email log private to the tenant', async () => {
    const foreign = await other.raw<EmailRow[]>('GET', '/emails');
    expect(foreign.status).toBe(200);
    expect(foreign.data).toEqual([]);
  });
});
