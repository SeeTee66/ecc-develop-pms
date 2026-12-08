/**
 * QA-14 (spec §3.1 + §3.2) — full cross-tenant isolation matrix.
 *
 * Two tenants, each with a room, a confirmed reservation and a stay. The matrix
 * proves, from every angle the product exposes, that tenant A can never read or
 * write tenant B's data:
 *
 *  1. list endpoints only echo the caller's rows (rooms, reservations, stays, audit);
 *  2. by-id reads/writes on B's objects answer 404 for A (no existence leak);
 *  3. availability does not disclose a foreign room (empty result, not "booked");
 *  4. audit trails do not mix;
 *  5. a business-date close by A leaves B untouched;
 *  6. at the database level, RLS fails closed with no tenant GUC, filters by GUC
 *     otherwise, and rejects a cross-tenant INSERT (the app role cannot bypass it).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { bootApp, shutdownApp, type TestApp } from './app';
import { runAsAppWithTenant } from './setup';
import { ApiClient, isoDateFromNow } from './index';
import type { AuditEntryDto, ReservationDto, RoomDto, StayDto } from '@resmart/contracts';

interface TenantFixture {
  id: string;
  client: ApiClient;
  roomId: string;
  reservationId: string;
  stayId: string;
}

describe('QA-14 — cross-tenant isolation matrix', () => {
  let testApp: TestApp;
  let A: TenantFixture;
  let B: TenantFixture;

  const A_DATES = { checkIn: isoDateFromNow(51), checkOut: isoDateFromNow(53) };
  const B_DATES = { checkIn: isoDateFromNow(61), checkOut: isoDateFromNow(63) };

  async function seed(email: string, name: string, dates: { checkIn: string; checkOut: string }): Promise<TenantFixture> {
    const client = new ApiClient(testApp.baseUrl);
    const tenant = await client.createTenant({
      name,
      timezone: 'UTC',
      adminEmail: email,
      adminPassword: 'supersecret1',
      adminName: `${name} Admin`
    });
    expect(tenant.status).toBe(201);
    client.setToken(tenant.data.token);

    const room = await client.createRoom({ name: `${name} Room`, baseRate: { amount: 12000, currency: 'EUR' } });
    expect(room.status).toBe(201);
    const reservation = await client.createReservation({
      roomId: room.data.id,
      checkIn: dates.checkIn,
      checkOut: dates.checkOut,
      guestName: `${name} Guest`
    });
    expect(reservation.status).toBe(201);
    const confirm = await client.updateReservationState(reservation.data.id, { to: 'confirmed', reason: 'deposit paid' });
    expect(confirm.status).toBe(200);
    const stay = await client.createStay({ reservationId: reservation.data.id });
    expect(stay.status).toBe(201);

    return {
      id: tenant.data.id,
      client,
      roomId: room.data.id,
      reservationId: reservation.data.id,
      stayId: stay.data.id
    };
  }

  beforeAll(async () => {
    testApp = await bootApp();
    A = await seed('a@tenancy.test', 'Tenant A', A_DATES);
    B = await seed('b@tenancy.test', 'Tenant B', B_DATES);
  }, 240_000);

  afterAll(async () => {
    await shutdownApp(testApp);
  }, 120_000);

  it('lists only the caller’s rows on every collection endpoint', async () => {
    const rooms = await A.client.listRooms();
    expect(rooms.status).toBe(200);
    expect(rooms.data.map((r: RoomDto) => r.id)).toEqual([A.roomId]);

    const reservations = await A.client.listReservations();
    expect(reservations.data.map((r: ReservationDto) => r.id)).toEqual([A.reservationId]);

    const stays = await A.client.listStays();
    expect(stays.data.map((s: StayDto) => s.id)).toEqual([A.stayId]);

    // The audit feed of A contains none of B's entities.
    const audit = await A.client.raw<AuditEntryDto[]>('GET', '/audit?limit=200');
    expect(audit.status).toBe(200);
    const bEntities = new Set([B.roomId, B.reservationId, B.stayId]);
    expect(audit.data.some((e) => bEntities.has(e.entityId))).toBe(false);
  });

  it('answers 404 to every by-id access on a foreign room, reservation and stay', async () => {
    const roomGet = await A.client.getRoom(B.roomId);
    const roomClean = await A.client.updateRoomCleaning(B.roomId, { to: 'clean', reason: 'cross-tenant probe' });
    const roomTech = await A.client.updateRoomTechnical(B.roomId, { to: 'out_of_service', reason: 'cross-tenant probe' });

    const resGet = await A.client.getReservation(B.reservationId);
    const resState = await A.client.updateReservationState(B.reservationId, { to: 'cancelled', reason: 'cross-tenant probe' });

    const stayGet = await A.client.getStay(B.stayId);
    const stayState = await A.client.updateStayState(B.stayId, { to: 'in_house', reason: 'cross-tenant probe' });

    for (const probe of [roomGet, roomClean, roomTech, resGet, resState, stayGet, stayState]) {
      expect(probe.status).toBe(404);
      expect(ApiClient.errorOf(probe).code).toBe('NOT_FOUND');
    }

    // The probes had no effect on B: its reservation is still confirmed.
    const bAfter = await B.client.getReservation(B.reservationId);
    expect(bAfter.status).toBe(200);
    expect(bAfter.data.state).toBe('confirmed');
  });

  it('does not disclose a foreign room through availability', async () => {
    const res = await A.client.queryAvailability(A_DATES.checkIn, A_DATES.checkOut, B.roomId);
    expect(res.status).toBe(200);
    expect(res.data.rooms).toEqual([]); // a foreign room is simply not in A's view

    // A's own room is visible and correctly booked for that window.
    const own = await A.client.queryAvailability(A_DATES.checkIn, A_DATES.checkOut, A.roomId);
    expect(own.data.rooms).toHaveLength(1);
    expect(own.data.rooms[0]!.sellable).toBe(false);
  });

  it('keeps business-date close strictly tenant-scoped', async () => {
    const closeA = await A.client.closeBusinessDate();
    expect(closeA.status).toBe(200);

    const bState = await B.client.getBusinessDateClose();
    expect(bState.status).toBe(200);
    expect(bState.data).toBeFalsy(); // B's calendar did not move with A's close (null/empty body)

    const aState = await A.client.getBusinessDateClose();
    expect(aState.data).not.toBeNull();
  });

  it('fails closed at the database level: no tenant GUC means no rows', async () => {
    for (const table of ['rooms', 'reservations', 'stays', 'audit_log']) {
      const { rows } = await runAsAppWithTenant(`select count(*)::int as n from ${table}`, null);
      expect(rows[0]!.n).toBe(0);
    }
  });

  it('filters by tenant GUC and rejects a cross-tenant INSERT as the app role', async () => {
    const own = await runAsAppWithTenant(`select id, tenant_id from rooms`, A.id);
    expect(own.rows).toHaveLength(1);
    expect(own.rows[0]!.tenant_id).toBe(A.id);

    // Same rows with B's GUC: B's room only.
    const theirs = await runAsAppWithTenant(`select id, tenant_id from rooms`, B.id);
    expect(theirs.rows).toHaveLength(1);
    expect(theirs.rows[0]!.tenant_id).toBe(B.id);

    // A cannot create a room that claims to belong to B: RLS rejects the row.
    await expect(
      runAsAppWithTenant(
        `insert into rooms (tenant_id, name, base_rate_minor) values ('${B.id}', 'Smuggled', 1000)`,
        A.id
      )
    ).rejects.toThrow(/row-level security/i);

    // Nor can it relabel its own room to another tenant.
    await expect(
      runAsAppWithTenant(`update rooms set tenant_id = '${B.id}' where id = '${A.roomId}'`, A.id)
    ).rejects.toThrow(/row-level security/i);
  });
});
