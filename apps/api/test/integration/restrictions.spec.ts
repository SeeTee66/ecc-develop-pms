/**
 * Stay restrictions (FR-06-03, FR-06-05): stop-sell, min/max stay, CTA/CTD,
 * advance booking and channel scope.
 *
 * The arithmetic and precedence are unit-tested in @resmart/domain; these specs
 * prove the wiring end to end — persistence, RLS isolation, audit, the
 * availability reason, refusal of a direct booking, refusal on the public
 * booking engine, and the "most specific row wins" rule across API boundaries.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { bootApp, shutdownApp, type TestApp } from './app';
import { ApiClient, type ApiError } from './index';
import type { AvailabilityDto, AuditEntryDto, MeDto } from '@resmart/contracts';

function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

describe('stay restrictions (FR-06-03)', () => {
  let testApp: TestApp;
  let client: ApiClient;
  let me: MeDto;
  let roomA: string;
  let roomB: string;
  let slug: string;
  let tenantB: ApiClient;

  async function newClient(name: string, email: string): Promise<ApiClient> {
    const c = new ApiClient(testApp.baseUrl);
    const tenant = await c.createTenant({
      name,
      timezone: 'Europe/Rome',
      adminEmail: email,
      adminPassword: 'supersecret1',
      adminName: `${name} Admin`
    });
    expect(tenant.status).toBe(201);
    c.setToken(tenant.data.token);
    return c;
  }

  beforeAll(async () => {
    testApp = await bootApp();
    const tenantClient = new ApiClient(testApp.baseUrl);
    const tenant = await tenantClient.createTenant({
      name: 'Hotel Restrizioni',
      timezone: 'Europe/Rome',
      adminEmail: 'restrictions@e2e.test',
      adminPassword: 'supersecret1',
      adminName: 'Restrizioni Admin'
    });
    expect(tenant.status).toBe(201);
    tenantClient.setToken(tenant.data.token);
    client = tenantClient;
    slug = tenant.data.slug;

    const meRes = await client.raw<MeDto>('GET', '/me');
    expect(meRes.status).toBe(200);
    me = meRes.data;

    const a = await client.createRoom({ name: 'Doppia Restrizioni', baseRate: { amount: 10000, currency: 'EUR' } });
    const b = await client.createRoom({ name: 'Suite Restrizioni', baseRate: { amount: 15000, currency: 'EUR' } });
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    roomA = a.data.id;
    roomB = b.data.id;

    tenantB = await newClient('Hotel Restrizioni B', 'restrictions-b@e2e.test');
  }, 240_000);

  afterAll(async () => {
    await shutdownApp(testApp);
  }, 120_000);

  it('persists a property-wide stop-sell, audits it, and excludes the room with a reason', async () => {
    const date = addDays(me.tenant.businessDate, 10);
    const created = await client.upsertRestriction({ stayDate: date, stopSell: true });
    expect(created.status).toBe(200);
    expect(created.data.stopSell).toBe(true);
    expect(created.data.roomId).toBeNull();

    const list = await client.listRestrictions(date, date);
    expect(list.status).toBe(200);
    expect(list.data.map((r) => r.id)).toContain(created.data.id);

    const audit = await client.raw<AuditEntryDto[]>('GET', '/audit?entityType=date_restriction&limit=100');
    expect(audit.status).toBe(200);
    expect(audit.data.map((e) => e.action)).toContain('date_restriction.created');

    const availability = await client.raw<AvailabilityDto>(
      'GET',
      `/availability?from=${date}&to=${addDays(date, 2)}`
    );
    expect(availability.status).toBe(200);
    const cell = availability.data.rooms.find((r) => r.roomId === roomA);
    expect(cell?.sellable).toBe(false);
    expect(cell?.reason).toBe('restricted');

    const quote = await client.quoteRates(roomA, date, addDays(date, 2));
    expect(quote.status).toBe(200);
    expect(quote.data.restrictions.sellable).toBe(false);
    expect(quote.data.restrictions.violations.map((v) => v.code)).toContain('STOP_SELL');

    const booking = await client.createReservation({
      roomId: roomA,
      checkIn: date,
      checkOut: addDays(date, 2),
      guestName: 'Ospite Stop Sell'
    } as never);
    expect(booking.status).toBe(409);
    expect(ApiClient.errorOf<ApiError>(booking).code).toBe('STAY_RESTRICTED');
    expect(ApiClient.errorOf<ApiError>(booking).message).toContain('stop-sell');

    // the row is upserted, not duplicated
    const updated = await client.upsertRestriction({ stayDate: date, stopSell: true, minStay: 2 });
    expect(updated.status).toBe(200);
    expect(updated.data.id).toBe(created.data.id);
    expect((await client.listRestrictions(date, date)).data).toHaveLength(1);
  });

  it('lets a room-specific row win over a property-wide row, as a whole row', async () => {
    const date = addDays(me.tenant.businessDate, 20);
    const property = await client.upsertRestriction({ stayDate: date, minStay: 3 });
    expect(property.status).toBe(200);

    const roomRule = await client.upsertRestriction({ stayDate: date, roomId: roomA, minStay: 1 });
    expect(roomRule.status).toBe(200);

    const twoNights = { checkIn: date, checkOut: addDays(date, 2), guestName: 'Ospite Min Stay' };
    const allowed = await client.createReservation({ roomId: roomA, ...twoNights } as never);
    expect(allowed.status).toBe(201);

    const blocked = await client.createReservation({ roomId: roomB, ...twoNights } as never);
    expect(blocked.status).toBe(409);
    expect(ApiClient.errorOf<ApiError>(blocked).code).toBe('STAY_RESTRICTED');
    expect(ApiClient.errorOf<ApiError>(blocked).message).toContain('minimum stay 3');

    const check = await client.checkRestrictions(roomB, date, addDays(date, 2));
    expect(check.status).toBe(200);
    expect(check.data.sellable).toBe(false);
    expect(check.data.violations[0].code).toBe('MIN_STAY');
  });

  it('enforces closed-to-arrival on the arrival date only', async () => {
    const date = addDays(me.tenant.businessDate, 30);
    const rule = await client.upsertRestriction({ stayDate: date, roomId: roomB, closedToArrival: true });
    expect(rule.status).toBe(200);

    const arrival = await client.createReservation({
      roomId: roomB,
      checkIn: date,
      checkOut: addDays(date, 1),
      guestName: 'Ospite CTA'
    } as never);
    expect(arrival.status).toBe(409);
    expect(ApiClient.errorOf<ApiError>(arrival).code).toBe('STAY_RESTRICTED');
    expect(ApiClient.errorOf<ApiError>(arrival).message).toContain('closed to arrival');

    // arriving the day after is fine: CTA is a rule about the arrival date
    const nextDay = await client.createReservation({
      roomId: roomB,
      checkIn: addDays(date, 1),
      checkOut: addDays(date, 2),
      guestName: 'Ospite CTA dopo'
    } as never);
    expect(nextDay.status).toBe(201);
  });

  it('measures advance booking from the property business date', async () => {
    const businessDate = me.tenant.businessDate;
    const early = addDays(businessDate, 5);
    const rule = await client.upsertRestriction({ stayDate: early, minAdvanceDays: 30 });
    expect(rule.status).toBe(200);

    const blocked = await client.createReservation({
      roomId: roomA,
      checkIn: early,
      checkOut: addDays(early, 1),
      guestName: 'Ospite Anticipo'
    } as never);
    expect(blocked.status).toBe(409);
    expect(ApiClient.errorOf<ApiError>(blocked).message).toContain('minimum advance booking 30');

    const removed = await client.removeRestriction(rule.data.id, 'test advance');
    expect(removed.status).toBe(200);
  });

  it('keeps a channel-specific stop-sell off the front desk but on the booking engine', async () => {
    const date = addDays(me.tenant.businessDate, 40);
    const rule = await client.upsertRestriction({ stayDate: date, channel: 'booking_engine', stopSell: true });
    expect(rule.status).toBe(200);

    const direct = await client.createReservation({
      roomId: roomA,
      checkIn: date,
      checkOut: addDays(date, 1),
      guestName: 'Ospite Diretto'
    } as never);
    expect(direct.status).toBe(201);

    const availability = await fetch(
      `${testApp.baseUrl}/public/hotels/${encodeURIComponent(slug)}/availability?from=${date}&to=${addDays(date, 1)}`
    );
    expect(availability.status).toBe(200);
    const body = (await availability.json()) as {
      rooms: { roomId: string; available: boolean; reason: string | null }[];
    };
    const publicRoom = body.rooms.find((r) => r.roomId === roomB);
    expect(publicRoom?.available).toBe(false);
    expect(publicRoom?.reason).toBe('restricted');

    const hold = await fetch(`${testApp.baseUrl}/public/hotels/${encodeURIComponent(slug)}/holds`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        roomId: roomB,
        checkIn: date,
        checkOut: addDays(date, 1),
        guestName: 'Ospite Booking Engine',
        guestEmail: 'engine@example.test'
      })
    });
    expect(hold.status).toBe(409);
    const holdBody = (await hold.json()) as ApiError;
    expect(holdBody.code).toBe('STAY_RESTRICTED');
  });

  it('requires a reason to remove a restriction and keeps tenants isolated', async () => {
    const date = addDays(me.tenant.businessDate, 50);
    const rule = await client.upsertRestriction({ stayDate: date, stopSell: true });
    expect(rule.status).toBe(200);

    const noReason = await client.removeRestriction(rule.data.id, '');
    expect(noReason.status).toBe(422);

    // another tenant never sees or touches this row
    const otherList = await tenantB.listRestrictions(date, date);
    expect(otherList.status).toBe(200);
    expect(otherList.data).toHaveLength(0);
    const foreignWrite = await tenantB.removeRestriction(rule.data.id, 'not mine');
    expect(foreignWrite.status).toBe(404);

    const removed = await client.removeRestriction(rule.data.id, 'stop-sell revocato');
    expect(removed.status).toBe(200);
    expect(removed.data.removed).toBe(true);

    const audit = await client.raw<AuditEntryDto[]>('GET', '/audit?entityType=date_restriction&limit=100');
    expect(audit.data.map((e) => e.action)).toContain('date_restriction.removed');

    const booking = await client.createReservation({
      roomId: roomB,
      checkIn: date,
      checkOut: addDays(date, 1),
      guestName: 'Ospite Dopo Rimozione'
    } as never);
    expect(booking.status).toBe(201);
  });

  it('refuses an incoherent restriction with 422', async () => {
    const date = addDays(me.tenant.businessDate, 60);
    const empty = await client.upsertRestriction({ stayDate: date });
    expect(empty.status).toBe(409);
    expect(ApiClient.errorOf<ApiError>(empty).code).toBe('INVALID_RESTRICTION');

    const inverted = await client.upsertRestriction({ stayDate: date, minStay: 5, maxStay: 2 });
    expect(inverted.status).toBe(409);
    expect(ApiClient.errorOf<ApiError>(inverted).code).toBe('INVALID_RESTRICTION');

    const invalidChannel = await client.raw('PUT', '/restrictions', { stayDate: date, channel: 'gds', stopSell: true });
    expect(invalidChannel.status).toBe(422);
  });
});
