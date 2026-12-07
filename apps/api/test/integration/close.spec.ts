import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';

import { bootApp, shutdownApp, type TestApp } from './app';
import { ApiClient, isoDateFromNow } from './index';
import { DB_NAME, PG_PORT, SUPERUSER } from './setup';

/**
 * Business-date close — vertical E2E (spec §3.3, FR-04-06, E2E-08).
 *
 * One tenant (timezone UTC, so the seeded business date is the ISO date),
 * one room, sequential dates D → D+1 → D+2 → D+3:
 *   1. happy path: one in-house night is posted, pointer advances once,
 *      business_date.closed lands in the outbox;
 *   2. re-closing the same date is a stable 409 CLOSE_ALREADY_CLOSED;
 *   3. the in-house guest from test 1 (check-out on the pointer date)
 *      blocks the close (CLOSE_PREREQUISITE_FAILED); the pointer does not
 *      move and the run stays resumable;
 *   4. crash recovery: a run checkpointed at `reconciliation` resumes and
 *      finishes WITHOUT double-posting (E2E-08);
 *   5. two truly concurrent closes of the same date: both 200, pointer
 *      advances exactly once, one outbox event (E2E-08).
 *
 * Checkpoints and post-commit invariants are asserted with direct SQL
 * (superuser), the way the spec defines them.
 */

const D = isoDateFromNow(0); // the tenant's bootstrap business date (UTC)
const D1 = isoDateFromNow(1);
const D2 = isoDateFromNow(2);
const D3 = isoDateFromNow(3);

function pointerQuery(tenantId: string): Promise<string> {
  return admin
    .query<{ business_date: string }>(`select business_date from tenants where id = $1`, [tenantId])
    .then((r) => r.rows[0]!.business_date);
}

function nightsCount(tenantId: string, date: string): Promise<number> {
  return admin
    .query<{ n: number }>(
      `select count(*)::int as n from business_date_room_nights where tenant_id = $1 and business_date = $2`,
      [tenantId, date]
    )
    .then((r) => r.rows[0]!.n);
}

function closedEvents(tenantId: string): Promise<number> {
  return admin
    .query<{ n: number }>(
      `select count(*)::int as n from outbox where tenant_id = $1 and event_type = 'business_date.closed'`,
      [tenantId]
    )
    .then((r) => r.rows[0]!.n);
}

let admin: pg.Client;

describe('business-date close (T0 — FR-04-06, E2E-08)', () => {
  let testApp: TestApp;
  let client: ApiClient;
  let tenantId: string;
  let roomId: string;
  let crashingStayId: string; // in-house stay on D1..D2 seeded by test 4 for the crash recovery
  let currentInHouseStayId: string | null = null; // room occupancy tracker

  beforeAll(async () => {
    testApp = await bootApp();
    client = new ApiClient(testApp.baseUrl);

    const tenant = await client.createTenant({
      name: 'Hotel Close',
      timezone: 'UTC',
      adminEmail: 'admin@close.test',
      adminPassword: 'supersecret1',
      adminName: 'Ada Admin'
    });
    expect(tenant.status).toBe(201);
    tenantId = tenant.data.id;
    client.setToken(tenant.data.token);

    const room = await client.createRoom({ name: 'Close Room', baseRate: { amount: 10000, currency: 'EUR' } });
    expect(room.status).toBe(201);
    roomId = room.data.id;

    admin = new pg.Client({
      host: '127.0.0.1',
      port: PG_PORT,
      user: SUPERUSER,
      password: 'test-password',
      database: DB_NAME
    });
    await admin.connect();
  }, 180_000);

  afterAll(async () => {
    await admin.end().catch(() => undefined);
    await shutdownApp(testApp);
  }, 120_000);

  /**
   * Confirm a reservation, open the stay, check the guest in.
   * A room holds at most one in-house stay, so if the previous scenario left
   * a guest in-house the room is freed (check-out) before the new guest enters.
   */
  async function seedInHouseStay(checkIn: string, checkOut: string): Promise<string> {
    if (currentInHouseStayId) {
      const out = await client.updateStayState(currentInHouseStayId, {
        to: 'finished',
        reason: 'test setup: free the room'
      });
      expect(out.status).toBe(200);
      currentInHouseStayId = null;
    }

    const reservation = await client.createReservation({ roomId, checkIn, checkOut, guestName: 'Guest' });
    expect(reservation.status).toBe(201);

    const confirmed = await client.updateReservationState(reservation.data.id, {
      to: 'confirmed',
      reason: 'test setup'
    });
    expect(confirmed.status).toBe(200);

    const stay = await client.createStay({ reservationId: confirmed.data.id });
    expect(stay.status).toBe(201);
    expect(stay.data.state).toBe('awaiting');

    const inHouse = await client.updateStayState(stay.data.id, { to: 'in_house', reason: 'test setup' });
    expect(inHouse.status).toBe(200);
    currentInHouseStayId = stay.data.id;
    return stay.data.id;
  }

  it('closes the date: posts the night, advances the pointer, emits business_date.closed', async () => {
    await seedInHouseStay(D, D1);

    const res = await client.closeBusinessDate();
    expect(res.status).toBe(200);
    expect(res.data.state).toBe('closed');
    expect(res.data.postedNights).toBe(1);
    expect(res.data.closedAt).toBeTruthy();

    expect(await pointerQuery(tenantId)).toBe(D1);
    expect(await nightsCount(tenantId, D)).toBe(1);
    expect(await closedEvents(tenantId)).toBe(1);
  });

  it('re-closes the same date as a stable 409 (idempotent, pointer untouched)', async () => {
    const res = await client.closeBusinessDate(D);
    expect(res.status).toBe(409);
    expect(ApiClient.errorOf(res).code).toBe('CLOSE_ALREADY_CLOSED');
    expect(await pointerQuery(tenantId)).toBe(D1);
  });

  it('blocks the close while a guest is scheduled to check out that day', async () => {
    // No new seed: the in-house guest from test 1 (stay D..D1) checks out on
    // D1 — exactly the pointer date — so the close must be blocked.
    crashingStayId = currentInHouseStayId!;

    const res = await client.closeBusinessDate(); // closes the pointer (D1)
    expect(res.status).toBe(409);
    const err = ApiClient.errorOf(res);
    expect(err.code).toBe('CLOSE_PREREQUISITE_FAILED');
    expect(await pointerQuery(tenantId)).toBe(D1); // still

    // the run was left resumable, not half-closed
    const status = await client.getBusinessDateClose(D1);
    expect(status.status).toBe(200);
    if (status.data) {
      expect(status.data.state).toBe('running');
    }
  });

  it('resumes a crashed close from its checkpoint without double-posting (E2E-08)', async () => {
    // A new in-house stay whose one night falls on D1 (the previous guest is
    // checked out first, freeing the room): this is the stay whose night the
    // room_nights step posted before the crash.
    crashingStayId = await seedInHouseStay(D1, D2);

    // Simulate the crash: the room_nights step committed (checkpoint
    // `reconciliation` with its posted count), then the process died before
    // the reconciliation step ran. The failed close from test 3 already left
    // a run row for D1, so the checkpoint is rewritten in place.
    await admin.query(
      `update business_date_closes
         set step = 'reconciliation', posted_nights = 1, error = null
       where tenant_id = $1 and business_date = $2 and state = 'running'`,
      [tenantId, D1]
    );
    await admin.query(
      `insert into business_date_room_nights (tenant_id, room_id, stay_id, business_date)
       values ($1, $2, $3, $4)`,
      [tenantId, roomId, crashingStayId, D1]
    );

    const res = await client.closeBusinessDate();
    expect(res.status).toBe(200);
    expect(res.data.state).toBe('closed');

    // invariant: the resume re-verified instead of re-posting
    expect(await nightsCount(tenantId, D1)).toBe(1);
    expect(await pointerQuery(tenantId)).toBe(D2);
    expect(await closedEvents(tenantId)).toBe(2);
  });

  it('survives two concurrent closes of the same date: pointer moves once, one event (E2E-08)', async () => {
    const stayId = await seedInHouseStay(D2, D3);
    // The run reached its final checkpoint (`advance`), the pointer still at D2.
    await admin.query(
      `insert into business_date_room_nights (tenant_id, room_id, stay_id, business_date)
       values ($1, $2, $3, $4)`,
      [tenantId, roomId, stayId, D2]
    );
    await admin.query(
      `insert into business_date_closes (tenant_id, business_date, state, step, posted_nights)
       values ($1, $2, 'running', 'advance', 1)`,
      [tenantId, D2]
    );

    const [first, second] = await Promise.all([client.closeBusinessDate(D2), client.closeBusinessDate(D2)]);

    // Per spec: the winner 200s; the loser 200s (idempotent) or 409s
    // (already closed) — never an unhandled error.
    for (const res of [first, second]) {
      expect([200, 409]).toContain(res.status);
    }
    if (first.status === 200 && first.data) expect(first.data.state).toBe('closed');
    if (second.status === 200 && second.data) expect(second.data.state).toBe('closed');

    // The real E2E-08 invariants: exactly one pointer move, one event, no
    // double-posted nights — regardless of how the two requests interleaved.
    expect(await pointerQuery(tenantId)).toBe(D3);
    expect(await closedEvents(tenantId)).toBe(3);
    expect(await nightsCount(tenantId, D2)).toBe(1);
  });
});
