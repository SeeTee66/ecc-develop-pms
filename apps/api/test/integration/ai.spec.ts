/**
 * Read-only AI (T3.5, DEC-07b/DEC-08): summaries and drafts are text for a human.
 * In this environment the provider is the sandbox: it returns the deterministic
 * fallback and labels it 'fallback' — nothing pretends a model answered.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { bootApp, shutdownApp, type TestApp } from './app';
import { ApiClient } from './index';

interface Suggestion {
  kind: string;
  provider: string;
  status: string;
  content: string;
}

describe('read-only AI suggestions (T3.5)', () => {
  let testApp: TestApp;
  let admin: ApiClient;
  let other: ApiClient;
  let reservationId: string;

  beforeAll(async () => {
    testApp = await bootApp();
    admin = new ApiClient(testApp.baseUrl);
    const tenant = await admin.createTenant({
      name: 'Hotel AI',
      timezone: 'Europe/Rome',
      adminEmail: 'ai@e2e.test',
      adminPassword: 'supersecret1',
      adminName: 'AI Admin'
    });
    admin.setToken(tenant.data.token);

    const room = await admin.createRoom({ name: 'Doppia AI', baseRate: { amount: 12000, currency: 'EUR' } });
    const reservation = await admin.createReservation({
      roomId: room.data.id,
      guestName: 'Elena Intelligenza',
      guestEmail: 'elena.ai@example.com',
      checkIn: '2026-11-10',
      checkOut: '2026-11-12'
    });
    reservationId = reservation.data.id;

    other = new ApiClient(testApp.baseUrl);
    const t2 = await other.createTenant({
      name: 'Hotel AI B',
      timezone: 'Europe/Rome',
      adminEmail: 'ai-b@e2e.test',
      adminPassword: 'supersecret1',
      adminName: 'B Admin'
    });
    other.setToken(t2.data.token);
  }, 240_000);

  afterAll(async () => {
    await shutdownApp(testApp);
  }, 120_000);

  it('summarises a reservation from PMS facts only', async () => {
    const summary = await admin.raw<Suggestion>('POST', `/ai/reservations/${reservationId}/summary`);
    expect(summary.status).toBe(201);
    expect(summary.data.kind).toBe('summary');
    expect(summary.data.provider).toBe('sandbox');
    expect(summary.data.status).toBe('fallback');
    expect(summary.data.content).toContain('Elena Intelligenza');
    expect(summary.data.content).toContain('Doppia AI');
    expect(summary.data.content).toContain('2026-11-10');
    expect(summary.data.content).toContain('240.00');
  });

  it('drafts a reply and logs both attempts in the audit trail', async () => {
    const draft = await admin.raw<Suggestion>('POST', `/ai/reservations/${reservationId}/draft`, { intent: 'arrival' });
    expect(draft.status).toBe(201);
    expect(draft.data.kind).toBe('reply_draft');
    expect(draft.data.content.length).toBeGreaterThan(20);

    const audit = await admin.raw<{ action: string; reason: string }[]>('GET', '/audit?entityType=reservation&limit=50');
    const actions = audit.data.map((e) => e.action);
    expect(actions).toContain('ai.summary_generated');
    expect(actions).toContain('ai.reply_draft_generated');
    expect(audit.data.find((e) => e.action === 'ai.summary_generated')?.reason).toContain('sandbox');
  });

  it('lists the stored suggestions for the reservation', async () => {
    const list = await admin.raw<Suggestion[]>('GET', `/ai/reservations/${reservationId}`);
    expect(list.status).toBe(200);
    expect(list.data.length).toBe(2);
    expect(list.data.map((s) => s.kind).sort()).toEqual(['reply_draft', 'summary']);
  });

  it('does not expose another tenant\'s reservation to the model surface', async () => {
    const foreign = await other.raw('POST', `/ai/reservations/${reservationId}/summary`);
    expect(foreign.status).toBe(404);
    const list = await other.raw<Suggestion[]>('GET', `/ai/reservations/${reservationId}`);
    expect(list.data).toEqual([]);
  });
});
