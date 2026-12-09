/**
 * Outbound ARI (T2.2, DEC-03b): what we push to the channel is exactly what the
 * PMS believes is sellable — booked, blocked and held nights go out as closed.
 * Only the sandbox adapter is exercised; the SiteMinder live path is NOT RUN.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { bootApp, shutdownApp, type TestApp } from './app';
import { ApiClient } from './index';

describe('channel manager ARI push (T2.2)', () => {
  let testApp: TestApp;
  let admin: ApiClient;
  let other: ApiClient;
  let roomA: string;
  let roomB: string;

  beforeAll(async () => {
    testApp = await bootApp();

    admin = new ApiClient(testApp.baseUrl);
    const tenant = await admin.createTenant({
      name: 'Hotel Distribuzione',
      timezone: 'Europe/Rome',
      adminEmail: 'channel@e2e.test',
      adminPassword: 'supersecret1',
      adminName: 'Channel Admin'
    });
    admin.setToken(tenant.data.token);

    const a = await admin.createRoom({ name: 'Doppia ARI', baseRate: { amount: 10000, currency: 'EUR' } });
    const b = await admin.createRoom({ name: 'Singola ARI', baseRate: { amount: 8000, currency: 'EUR' } });
    roomA = a.data.id;
    roomB = b.data.id;

    // One sold night on room A (10 May), one blocked night on room B (11 May).
    const reservation = await admin.createReservation({ roomId: roomA, guestName: 'Cliente OTA', checkIn: '2026-05-10', checkOut: '2026-05-11' });
    expect(reservation.status).toBe(201);
    const block = await admin.createBlock({ roomId: roomB, from: '2026-05-11', to: '2026-05-12', reason: 'manutenzione' });
    expect(block.status).toBe(201);

    other = new ApiClient(testApp.baseUrl);
    const t2 = await other.createTenant({
      name: 'Hotel Distribuzione B',
      timezone: 'Europe/Rome',
      adminEmail: 'channel-b@e2e.test',
      adminPassword: 'supersecret1',
      adminName: 'B Admin'
    });
    other.setToken(t2.data.token);
  }, 240_000);

  afterAll(async () => {
    await shutdownApp(testApp);
  }, 120_000);

  it('pushes availability and rate for every room and night', async () => {
    const push = await admin.pushChannels('2026-05-09', '2026-05-13');
    expect(push.status).toBe(201);
    expect(push.data.pushed).toBe(8); // 2 rooms × 4 nights
    expect(push.data.accepted).toBe(8);
    expect(push.data.rejected).toBe(0);
    expect(push.data.provider).toBe('siteminder_sandbox');

    const rows = await admin.listPushes('2026-05-09', '2026-05-13');
    expect(rows.status).toBe(200);
    expect(rows.data).toHaveLength(8);

    // Free night: open with the nightly rate.
    const free = rows.data.find((r) => r.roomId === roomA && r.date === '2026-05-09');
    expect(free?.available).toBe(true);
    expect(free?.rate?.amount).toBe(10000);

    // Sold night on A and blocked night on B: closed, no rate.
    const sold = rows.data.find((r) => r.roomId === roomA && r.date === '2026-05-10');
    expect(sold?.available).toBe(false);
    expect(sold?.rate).toBeNull();

    const blocked = rows.data.find((r) => r.roomId === roomB && r.date === '2026-05-11');
    expect(blocked?.available).toBe(false);
    expect(blocked?.rate).toBeNull();
  });

  it('closes the nights covered by a live public hold', async () => {
    const hold = await fetch(`${testApp.baseUrl}/public/hotels/hotel-distribuzione/holds`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ roomId: roomA, checkIn: '2026-06-01', checkOut: '2026-06-02', guestName: 'Hold OTA', guestEmail: 'hold@example.com' })
    });
    expect(hold.status).toBe(201);

    const push = await admin.pushChannels('2026-06-01', '2026-06-02');
    expect(push.data.pushed).toBe(2);
    const rows = await admin.listPushes('2026-06-01', '2026-06-02');
    expect(rows.data.find((r) => r.roomId === roomA)?.available).toBe(false);
    expect(rows.data.find((r) => r.roomId === roomB)?.available).toBe(true);
  });

  it('bounds the push window and isolates tenants', async () => {
    const tooLong = await admin.pushChannels('2026-01-01', '2026-12-31');
    expect(tooLong.status).toBe(409);
    expect(ApiClient.errorOf(tooLong).code).toBe('CHANNEL_WINDOW_TOO_LONG');

    const foreign = await other.listPushes('2026-05-09', '2026-05-13');
    expect(foreign.data).toEqual([]);
  });

  it('records the push in the audit trail', async () => {
    const audit = await admin.raw<{ action: string; reason: string }[]>('GET', '/audit?entityType=room&limit=100');
    const pushed = audit.data.filter((e) => e.action === 'channel.pushed');
    expect(pushed.length).toBeGreaterThan(0);
    expect(pushed[0]?.reason).toContain('ARI entries');
  });
});
