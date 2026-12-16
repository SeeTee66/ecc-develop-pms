/**
 * iCal bridge (T2.2b): export feed lists closed nights for one room; import feed
 * materialises upstream events as blocks, updates moved ones and releases the
 * ones cancelled upstream — without duplicating anything.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { bootApp, shutdownApp, type TestApp } from './app';
import { ApiClient } from './index';

describe('iCal feeds', () => {
  let testApp: TestApp;
  let admin: ApiClient;
  let roomA: string;
  let roomB: string;
  let exportPath: string;

  beforeAll(async () => {
    // The import side pulls over HTTP; allow the loopback target for the test server only.
    process.env.WEBHOOK_ALLOW_PRIVATE_TARGETS = 'true';
    // Real timer, short tick: the test proves the worker syncs without a button.
    process.env.ICAL_SCHEDULER_INTERVAL_MS = '2000';
    testApp = await bootApp();
    admin = new ApiClient(testApp.baseUrl);
    const tenant = await admin.createTenant({
      name: 'Hotel iCal',
      timezone: 'Europe/Rome',
      adminEmail: 'ical-admin@e2e.test',
      adminPassword: 'supersecret1',
      adminName: 'iCal Admin'
    });
    admin.setToken(tenant.data.token);

    const a = await admin.createRoom({ name: '101', baseRate: { amount: 10000, currency: 'EUR' } });
    const b = await admin.createRoom({ name: '102', baseRate: { amount: 10000, currency: 'EUR' } });
    roomA = a.data.id;
    roomB = b.data.id;

    await admin.createReservation({ roomId: roomA, checkIn: '2027-03-10', checkOut: '2027-03-13', guestName: 'Rossi' });
  }, 240_000);

  afterAll(async () => {
    delete process.env.WEBHOOK_ALLOW_PRIVATE_TARGETS;
    delete process.env.ICAL_SCHEDULER_INTERVAL_MS;
    await shutdownApp(testApp);
  }, 120_000);

  it('creates an export link and serves the room calendar publicly', async () => {
    const created = await admin.raw<{ path: string }>('POST', '/ical/feeds/export', { roomId: roomA, label: 'Booking camera 101' });
    expect(created.status).toBe(201);
    exportPath = created.data.path;
    expect(exportPath).toMatch(/^\/public\/ical\/[a-f0-9]{48}\.ics$/);

    const feed = await fetch(`${testApp.baseUrl}${exportPath}`);
    expect(feed.status).toBe(200);
    expect(feed.headers.get('content-type')).toContain('text/calendar');
    const body = await feed.text();
    expect(body).toContain('BEGIN:VCALENDAR');
    expect(body).toContain('DTSTART;VALUE=DATE:20270310');
    expect(body).toContain('DTEND;VALUE=DATE:20270313');

    const unknown = await fetch(`${testApp.baseUrl}/public/ical/${'0'.repeat(48)}.ics`);
    expect(unknown.status).toBe(404);
  });

  it('imports an upstream feed into blocks and is idempotent on re-sync', async () => {
    // The PMS exports room A; we subscribe room B to it, as an OTA feed would be.
    const imported = await admin.raw<{ id: string }>('POST', '/ical/feeds/import', {
      roomId: roomB,
      url: `${testApp.baseUrl}${exportPath}`,
      label: 'Canale esterno'
    });
    expect(imported.status).toBe(201);

    const first = await admin.raw<{ created: number; updated: number; removed: number }>('POST', `/ical/feeds/${imported.data.id}/sync`);
    expect(first.status).toBe(201);
    expect(first.data.created).toBe(1);
    expect(first.data.removed).toBe(0);

    const second = await admin.raw<{ created: number; updated: number; removed: number }>('POST', `/ical/feeds/${imported.data.id}/sync`);
    expect(second.data.created).toBe(0);
    expect(second.data.updated).toBe(0);
    expect(second.data.removed).toBe(0);

    // Room B now has 2027-03-10..13 blocked, so availability for those nights is zero.
    const availability = await admin.queryAvailability('2027-03-10', '2027-03-13', roomB);
    expect(availability.status).toBe(200);
    const room = availability.data.rooms.find((r) => r.roomId === roomB);
    expect(room?.sellable).toBe(false);
    expect(room?.reason).toBe('blocked');
  });

  it('releases the block when the upstream event disappears', async () => {
    const feeds = await admin.raw<Array<{ id: string }>>('GET', '/ical/feeds');
    const feed = feeds.data.find((f) => f.id) ? feeds.data[0]! : null;
    expect(feed).not.toBeNull();

    // Cancel the reservation in room A: it leaves the exported calendar.
    const reservations = await admin.listReservations();
    const reservation = reservations.data.find((r) => r.roomId === roomA)!;
    await admin.updateReservationState(reservation.id, { to: 'cancelled', reason: 'test iCal' });

    const importId = (await admin.raw<Array<{ id: string; kind: string }>>('GET', '/ical/feeds')).data.find((f) => f.kind === 'import')!.id;
    const sync = await admin.raw<{ removed: number; created: number }>('POST', `/ical/feeds/${importId}/sync`);
    expect(sync.data.removed).toBe(1);
    expect(sync.data.created).toBe(0);
  });

  it('syncs due import feeds automatically without pressing a button', async () => {
    const created = await admin.raw<{ id: string }>('POST', '/ical/feeds/import', {
      roomId: roomB,
      // Distinct URL (query ignored by the server) to satisfy the one-feed-per-room-and-url rule.
      url: `${testApp.baseUrl}${exportPath}?scheduled=1`,
      label: 'Sincronizzato dal worker'
    });
    expect(created.status).toBe(201);

    const deadline = Date.now() + 20_000;
    let syncedAt: string | null = null;
    while (Date.now() < deadline) {
      const feeds = await admin.raw<Array<{ id: string; lastSyncedAt: string | null }>>('GET', '/ical/feeds');
      syncedAt = feeds.data.find((feed) => feed.id === created.data.id)?.lastSyncedAt ?? null;
      if (syncedAt) break;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    expect(syncedAt).not.toBeNull();
  });

  it('refuses private import targets when the opt-in is off', async () => {
    delete process.env.WEBHOOK_ALLOW_PRIVATE_TARGETS;
    delete process.env.ICAL_SCHEDULER_INTERVAL_MS;
    const rejected = await admin.raw('POST', '/ical/feeds/import', { roomId: roomB, url: 'http://127.0.0.1:4400/x.ics', label: 'loopback' });
    expect(rejected.status).toBe(409);
    expect(ApiClient.errorOf(rejected).code).toBe('ICAL_TARGET_BLOCKED');
  });
});
