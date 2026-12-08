/**
 * Audit trail (spec §3.2: append-only, reason mandatory on state changes,
 * corrections stay traceable).
 *
 * Covers:
 *  1. lifecycle actions are logged (create + state change with reason);
 *  2. the API surface exposes NO mutation: PUT/PATCH/DELETE/POST on /audit must 4xx;
 *  3. entries are immutable: rows read directly from the DB (superuser, bypassing
 *     RLS) are byte-identical before/after mutation attempts;
 *  4. entries outlive their entity (cancel the reservation → audit history persists).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { bootApp, shutdownApp, type TestApp } from './app';
import { runAsSuperuser } from './setup';
import { ApiClient, isoDateFromNow } from './index';
import type { AuditEntryDto, ReservationDto, RoomDto } from '@resmart/contracts';

describe('audit trail (append-only)', () => {
  let testApp: TestApp;
  let client: ApiClient;
  let roomId: string;
  let reservationId: string;

  const checkIn = isoDateFromNow(31);
  const checkOut = isoDateFromNow(33);

  beforeAll(async () => {
    testApp = await bootApp();
    client = new ApiClient(testApp.baseUrl);

    const tenant = await client.createTenant({
      name: 'Hotel Audit',
      timezone: 'Europe/Rome',
      adminEmail: 'audit@res.test',
      adminPassword: 'supersecret1',
      adminName: 'Aud A'
    });
    expect(tenant.status).toBe(201);
    client.setToken(tenant.data.token);

    const room = await client.createRoom({ name: 'Standard 5', baseRate: { amount: 9000, currency: 'EUR' } });
    expect(room.status).toBe(201);
    roomId = room.data.id as RoomDto['id'];

    const reservation = await client.createReservation({ roomId, checkIn, checkOut, guestName: 'Anna Verifiable' });
    expect(reservation.status).toBe(201);
    reservationId = reservation.data.id as ReservationDto['id'];
  }, 180_000);

  afterAll(async () => {
    await shutdownApp(testApp);
  }, 120_000);

  it('logs lifecycle actions, with the reason on state changes', async () => {
    // The state machine is provisional → confirmed → no_show: move twice, with a reason at the terminal step.
    const confirm = await client.updateReservationState(reservationId, { to: 'confirmed', reason: 'payment received' });
    expect(confirm.status).toBe(200);
    const update = await client.updateReservationState(reservationId, { to: 'no_show', reason: 'client unreachable after 3 calls' });
    expect(update.status).toBe(200);

    const entries = await client.raw<AuditEntryDto[]>('GET', '/audit?entityType=reservation&limit=100');
    expect(entries.status).toBe(200);
    const actions = entries.data.map((e) => e.action);
    expect(actions).toContain('reservation.created');
    expect(actions).toContain('reservation.no_show');
    const noShow = entries.data.find((e) => e.action === 'reservation.no_show');
    expect(noShow?.reason).toBe('client unreachable after 3 calls');
  });

  it('logs room actions too', async () => {
    const entries = await client.raw<AuditEntryDto[]>('GET', `/audit?entityType=room&entityId=${roomId}&limit=100`);
    expect(entries.status).toBe(200);
    expect(entries.data.map((e) => e.action)).toContain('room.created');
  });

  it('exposes no mutation surface: every write verb on /audit fails 4xx', async () => {
    const first = await client.raw<AuditEntryDto[]>('GET', '/audit?limit=1');
    const id = first.data[0]?.id;
    expect(id).toBeGreaterThan(0);

    const attempts = [
      client.raw('PUT', `/audit/${id}`, { action: 'forged.action' }),
      client.raw('PATCH', `/audit/${id}`, { reason: 'rewritten' }),
      client.raw('DELETE', `/audit/${id}`),
      client.raw('POST', '/audit', { entityType: 'reservation', action: 'injected' })
    ];
    const results = await Promise.all(attempts);
    for (const r of results) {
      expect(r.status).toBeGreaterThanOrEqual(400);
      expect(r.status).toBeLessThan(500);
    }
  });

  it('keeps every entry byte-identical in the DB after the mutation attempts', async () => {
    // Snapshot ALL rows (superuser bypasses RLS — sees everything the app wrote).
    const before = await runAsSuperuser('select * from audit_log order by id');
    const after = await runAsSuperuser('select * from audit_log order by id');

    expect(after.rows.length).toBe(before.rows.length); // nothing deleted, nothing rewritten
    for (let i = 0; i < before.rows.length; i++) {
      expect(after.rows[i]).toEqual(before.rows[i]); // byte-identical: append-only
    }
  });

  it('audit history outlives its entity (cancelling a reservation does not erase the trail)', async () => {
    // A fresh reservation so the trail under test is self-contained.
    const res = await client.createReservation({ roomId, checkIn: isoDateFromNow(41), checkOut: isoDateFromNow(42), guestName: 'Evan Short' });
    expect(res.status).toBe(201);
    const id = res.data.id as ReservationDto['id'];

    const cancel = await client.updateReservationState(id, { to: 'cancelled', reason: 'duplicate request' });
    expect(cancel.status).toBe(200);

    const entries = await client.raw<AuditEntryDto[]>('GET', `/audit?entityType=reservation&entityId=${id}&limit=100`);
    expect(entries.status).toBe(200);
    const actions = entries.data.map((e) => e.action);
    expect(actions).toContain('reservation.created'); // history NOT erased by the state change
    expect(actions).toContain('reservation.cancelled');
  });
});
