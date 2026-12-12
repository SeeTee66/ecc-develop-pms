/**
 * FR-25-06 — integration console: every connector reports state, last activity and
 * errors from its own log, and the outward-only adapters can be paused per tenant.
 * Pausing is explicit: the ARI push refuses, email is recorded as 'suppressed', the
 * AI uses its deterministic fallback. Configuration-only connectors cannot be paused.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { bootApp, shutdownApp, type TestApp } from './app';
import { ApiClient } from './index';
import type { ApiError } from './index';

const NO_AUTH: Record<string, string> = { 'content-type': 'application/json' };

async function post<T>(url: string, body: unknown, headers: Record<string, string> = NO_AUTH): Promise<{ status: number; data: T }> {
  const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, data: (text ? JSON.parse(text) : undefined) as T };
}

describe('integration console connectors (FR-25-06)', () => {
  let testApp: TestApp;
  let admin: ApiClient;
  let other: ApiClient;
  let reception: ApiClient;
  let slug: string;
  let roomId: string;

  beforeAll(async () => {
    testApp = await bootApp();
    admin = new ApiClient(testApp.baseUrl);
    const tenant = await admin.createTenant({
      name: 'Hotel Connettori',
      timezone: 'Europe/Rome',
      adminEmail: 'connettori@e2e.test',
      adminPassword: 'supersecret1',
      adminName: 'Connettori Admin'
    });
    admin.setToken(tenant.data.token);
    slug = tenant.data.slug;

    const room = await admin.createRoom({ name: 'Doppia Connettori', baseRate: { amount: 10000, currency: 'EUR' } });
    roomId = room.data.id;

    const staff = await admin.createUser({
      email: 'connettori-reception@e2e.test',
      name: 'Reception Connettori',
      role: 'reception',
      password: 'reception-pass-1'
    });
    expect(staff.status).toBe(201);
    reception = new ApiClient(testApp.baseUrl);
    reception.setToken((await reception.login('connettori-reception@e2e.test', 'reception-pass-1')).data.token);

    other = new ApiClient(testApp.baseUrl);
    const t2 = await other.createTenant({
      name: 'Hotel Connettori B',
      timezone: 'Europe/Rome',
      adminEmail: 'connettori-b@e2e.test',
      adminPassword: 'supersecret1',
      adminName: 'B Admin'
    });
    other.setToken(t2.data.token);
  }, 240_000);

  afterAll(async () => {
    await shutdownApp(testApp);
  }, 120_000);

  it('reports every connector from its own log', async () => {
    const list = await admin.listConnectors();
    expect(list.status).toBe(200);
    expect(list.data.map((c) => c.key)).toEqual(['siteminder_ari', 'resend_email', 'openai_ai', 'stripe_payments', 'webhooks']);
    for (const connector of list.data) {
      expect(connector.enabled).toBe(true);
      expect(connector.state).toBe('ok');
      // Webhooks really leave the process (no sandbox adapter); providers default to sandbox.
      expect(connector.mode).toBe(connector.key === 'webhooks' ? 'live' : 'sandbox');
      expect(connector.attempts24h).toBe(0);
    }
    expect(list.data.filter((c) => c.pausable).map((c) => c.key)).toEqual(['siteminder_ari', 'resend_email', 'openai_ai']);
    expect(list.data.find((c) => c.key === 'webhooks')!.pausable).toBe(false);
  });

  it('refuses to pause without a reason and records the pause with an audit entry', async () => {
    const invalid = await admin.updateConnector('siteminder_ari', { enabled: false, reason: '' } as never);
    expect(invalid.status).toBe(422);

    const paused = await admin.updateConnector('siteminder_ari', { enabled: false, reason: 'manutenzione del canale' });
    expect(paused.status).toBe(200);
    expect(paused.data.enabled).toBe(false);
    expect(paused.data.state).toBe('paused');
    expect(paused.data.pausedReason).toBe('manutenzione del canale');
    expect(paused.data.pausedAt).not.toBeNull();

    const audit = (await admin.listAudit('connector')).data;
    expect(audit.some((row) => row.action === 'connector.paused' && row.reason === 'manutenzione del canale')).toBe(true);

    // RLS: the other property still sees its own connector enabled.
    const mine = await other.listConnectors();
    expect(mine.data.find((c) => c.key === 'siteminder_ari')!.enabled).toBe(true);
  });

  it('refuses the ARI push while paused and works again after resuming', async () => {
    const blocked = await admin.pushChannels('2026-09-01', '2026-09-03');
    expect(blocked.status).toBe(409);
    expect(ApiClient.errorOf<ApiError>(blocked).code).toBe('CONNECTOR_PAUSED');

    const resumed = await admin.updateConnector('siteminder_ari', { enabled: true, reason: 'canale ripristinato' });
    expect(resumed.status).toBe(200);
    expect(resumed.data.state).toBe('ok');

    const push = await admin.pushChannels('2026-09-01', '2026-09-03');
    expect(push.status).toBe(201);
    expect(push.data.pushed).toBe(2);

    // The console reads the adapter log: attempts are visible in the window.
    const list = await admin.listConnectors();
    const ari = list.data.find((c) => c.key === 'siteminder_ari')!;
    expect(ari.attempts24h).toBe(2);
    expect(ari.failures24h).toBe(0);
    expect(ari.hoursSinceSuccess).not.toBeNull();
  });

  it('records the confirmation email as suppressed while the email connector is paused', async () => {
    const paused = await admin.updateConnector('resend_email', { enabled: false, reason: 'dominio in verifica' });
    expect(paused.status).toBe(200);

    const hold = await post<{ token: string }>(testApp.baseUrl + '/public/hotels/' + slug + '/holds', {
      roomId,
      checkIn: '2026-10-01',
      checkOut: '2026-10-03',
      guestName: 'Paola Soppressa',
      guestEmail: 'paola@example.com'
    });
    expect(hold.status).toBe(201);

    const booked = await post<{ reservationId: string }>(
      testApp.baseUrl + '/public/hotels/' + slug + '/bookings',
      { holdToken: hold.data.token, guestEmail: 'paola@example.com' },
      { ...NO_AUTH, 'idempotency-key': 'conn-key-0001' }
    );
    expect(booked.status).toBe(201);

    const emails = (await admin.listEmails()).data;
    const row = emails.find((e) => e.recipient === 'paola@example.com');
    expect(row).toBeTruthy();
    expect(row!.status).toBe('suppressed');

    const list = await admin.listConnectors();
    const mail = list.data.find((c) => c.key === 'resend_email')!;
    expect(mail.failures24h).toBeGreaterThan(0);
    expect(mail.state).toBe('paused');
  });

  it('keeps environment-configured connectors read-only and enforces permissions', async () => {
    const payments = await admin.updateConnector('stripe_payments', { enabled: false, reason: 'non pausabile' });
    expect(payments.status).toBe(409);
    expect(ApiClient.errorOf<ApiError>(payments).code).toBe('CONNECTOR_NOT_PAUSABLE');

    const unknown = await admin.updateConnector('nope', { enabled: false, reason: 'sconosciuto' });
    expect(unknown.status).toBe(422);

    const denied = await reception.updateConnector('openai_ai', { enabled: false, reason: 'senza permesso' });
    expect(denied.status).toBe(403);
  });
});
