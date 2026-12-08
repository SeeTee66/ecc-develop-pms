/**
 * QA-01 (spec §3.1) — concurrent sales of the LAST unit of a room.
 *
 * N parallel POST /reservations for the same room + dates. The DB exclusion
 * constraint (btree_gist, migration 0001) is the source of truth: exactly one
 * insert can win, every other must lose with ROOM_UNAVAILABLE — and the DB
 * must contain exactly ONE row for that date range (no double booking), which
 * we verify directly as superuser (bypassing RLS) so the invariant is checked
 * where it is enforced, not through the API's view of it.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { bootApp, shutdownApp, type TestApp } from './app';
import { runAsSuperuser } from './setup';
import { ApiClient, isoDateFromNow } from './index';

describe('concurrency: last-unit sales on the same room (QA-01)', () => {
  let testApp: TestApp;
  let client: ApiClient;
  let roomId: string;

  const checkIn = isoDateFromNow(21);
  const checkOut = isoDateFromNow(23);
  const CONCURRENT = 6;

  beforeAll(async () => {
    testApp = await bootApp();
    client = new ApiClient(testApp.baseUrl);

    const tenant = await client.createTenant({
      name: 'Hotel Concurrency',
      timezone: 'Europe/Rome',
      adminEmail: 'conc@res.test',
      adminPassword: 'supersecret1',
      adminName: 'Con Curator'
    });
    expect(tenant.status).toBe(201);
    client.setToken(tenant.data.token);

    const room = await client.createRoom({ name: 'Junior Suite', baseRate: { amount: 15000, currency: 'EUR' } });
    expect(room.status).toBe(201);
    roomId = room.data.id;
  }, 180_000);

  afterAll(async () => {
    await shutdownApp(testApp);
  }, 120_000);

  it('sells the last unit to exactly one of N concurrent sales', async () => {
    const results = await Promise.all(
      Array.from({ length: CONCURRENT }, (_, i) =>
        client.createReservation({ roomId, checkIn, checkOut, guestName: `Guest ${i}` })
      )
    );

    const won = results.filter((r) => r.status === 201);
    const lost = results.filter((r) => r.status === 409);

    expect(won).toHaveLength(1);
    expect(lost).toHaveLength(CONCURRENT - 1);
    for (const r of lost) {
      expect(ApiClient.errorOf(r).code).toBe('ROOM_UNAVAILABLE');
    }
  });

  it('never overbooks: the date range holds exactly one reservation row (checked in the DB)', async () => {
    // roomId/checkIn/checkOut are values this spec generated — safe as literals.
    const result = await runAsSuperuser(
      `select count(*)::int as n from reservations
        where room_id = '${roomId}' and daterange(check_in, check_out) && daterange('${checkIn}', '${checkOut}')`
    );
    expect(result.rows[0].n).toBe(1);
  });

  it('availability shows the room as booked, with a verifiable reason', async () => {
    const res = await client.queryAvailability(checkIn, checkOut, roomId);
    expect(res.status).toBe(200);
    const entry = res.data.rooms.find((r) => r.roomId === roomId);
    expect(entry).toBeDefined();
    expect(entry!.sellable).toBe(false);
    expect(entry!.reason).toBe('booked');
  });
});
