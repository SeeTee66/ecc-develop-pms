/**
 * T3.21 — upselling in the guest portal (FR-15-03/04): the guest sees active
 * offers with their incremental price, can order one only while the stay is in
 * house, and the order is the same single folio charge a reception sale posts.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { bootApp, shutdownApp, type TestApp } from './app';
import { ApiClient } from './index';

const JSON_HEADERS: Record<string, string> = { 'content-type': 'application/json' };

async function call<T>(
  method: string,
  url: string,
  body?: unknown,
  extraHeaders: Record<string, string> = {}
): Promise<{ status: number; data: T }> {
  const res = await fetch(url, {
    method,
    headers: { ...JSON_HEADERS, ...extraHeaders },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await res.text();
  return { status: res.status, data: (text ? JSON.parse(text) : undefined) as T };
}

interface PortalOffer {
  id: string;
  name: string;
  description: string | null;
  price: { amount: number; currency: string };
  sold: boolean;
}

interface PortalStay {
  inHouse: boolean;
  offers: PortalOffer[];
  purchases: { offerId: string; name: string; price: { amount: number; currency: string } }[];
}

describe('guest portal upselling (T3.21)', () => {
  let testApp: TestApp;
  let admin: ApiClient;
  let other: ApiClient;
  let token: string;
  let stayId: string;
  let breakfastId: string;
  let foreignOfferId: string;

  beforeAll(async () => {
    testApp = await bootApp();
    admin = new ApiClient(testApp.baseUrl);
    const tenant = await admin.createTenant({
      name: 'Hotel Portal Upsell',
      timezone: 'Europe/Rome',
      adminEmail: 'portal-upsell@e2e.test',
      adminPassword: 'supersecret1',
      adminName: 'Portal Upsell Admin'
    });
    admin.setToken(tenant.data.token);

    other = new ApiClient(testApp.baseUrl);
    const t2 = await other.createTenant({
      name: 'Hotel Portal Upsell B',
      timezone: 'Europe/Rome',
      adminEmail: 'portal-upsell-b@e2e.test',
      adminPassword: 'supersecret1',
      adminName: 'B Admin'
    });
    other.setToken(t2.data.token);
    const foreign = await other.raw<{ id: string }>('POST', '/upsells', {
      name: 'Transfer aeroporto',
      price: { amount: 5000, currency: 'EUR' }
    });
    foreignOfferId = foreign.data.id;

    const room = await admin.createRoom({ name: 'Doppia Portale', baseRate: { amount: 10000, currency: 'EUR' } });
    const hold = await call<{ token: string }>('POST', `${testApp.baseUrl}/public/hotels/${tenant.data.slug}/holds`, {
      roomId: room.data.id,
      checkIn: '2027-02-10',
      checkOut: '2027-02-12',
      guestName: 'Elena Portale',
      guestEmail: 'elena@example.com'
    });
    expect(hold.status).toBe(201);
    const booked = await call<{ portalToken: string; reservationId: string }>(
      'POST',
      `${testApp.baseUrl}/public/hotels/${tenant.data.slug}/bookings`,
      { holdToken: hold.data.token, guestEmail: 'elena@example.com' },
      { 'idempotency-key': 'portal-upsell-0001' }
    );
    expect(booked.status).toBe(201);
    token = booked.data.portalToken;

    const breakfast = await admin.raw<{ id: string }>('POST', '/upsells', {
      name: 'Colazione in camera',
      description: 'Servita dalle 7 alle 10',
      price: { amount: 1500, currency: 'EUR' }
    });
    breakfastId = breakfast.data.id;
    const spa = await admin.raw<{ id: string }>('POST', '/upsells', {
      name: 'Percorso spa',
      price: { amount: 4000, currency: 'EUR' }
    });
    await admin.raw('PATCH', `/upsells/${spa.data.id}/deactivate`);

    const reservation = await admin.raw<{ id: string }[]>('GET', '/reservations');
    const mine = reservation.data.find((r) => r.id === booked.data.reservationId);
    expect(mine).toBeDefined();
    await admin.updateReservationState(booked.data.reservationId, { to: 'confirmed', reason: 'confermata' });
    const stay = await admin.raw<{ id: string }>('POST', '/stays', { reservationId: booked.data.reservationId });
    expect(stay.status).toBe(201);
    stayId = stay.data.id;
  }, 240_000);

  afterAll(async () => {
    await shutdownApp(testApp);
  }, 120_000);

  it('shows only the active offers and refuses an order before check-in', async () => {
    const stay = await call<PortalStay>('GET', `${testApp.baseUrl}/public/stay/${token}`);
    expect(stay.status).toBe(200);
    expect(stay.data.inHouse).toBe(false);
    expect(stay.data.offers.map((o) => o.name)).toEqual(['Colazione in camera']);
    expect(stay.data.offers[0]?.price).toEqual({ amount: 1500, currency: 'EUR' });
    expect(stay.data.offers[0]?.sold).toBe(false);
    expect(stay.data.purchases).toEqual([]);

    const early = await call<{ code?: string }>('POST', `${testApp.baseUrl}/public/stay/${token}/upsells`, {
      offerId: breakfastId
    });
    expect(early.status).toBe(409);
    expect(early.data.code).toBe('STAY_NOT_IN_HOUSE');
  });

  it('orders an offer during the stay as one charge on the open folio', async () => {
    await admin.updateStayState(stayId, { to: 'in_house', reason: 'check-in' });
    const folio = await admin.openFolio(stayId);
    const before = folio.data.balance.amount;

    const stay = await call<PortalStay>('GET', `${testApp.baseUrl}/public/stay/${token}`);
    expect(stay.data.inHouse).toBe(true);

    const order = await call<{ price: { amount: number }; movementId: string }>(
      'POST',
      `${testApp.baseUrl}/public/stay/${token}/upsells`,
      { offerId: breakfastId }
    );
    expect(order.status).toBe(201);
    expect(order.data.price.amount).toBe(1500);
    expect(order.data.movementId).toBeTruthy();

    const after = await admin.folioByStay(stayId);
    expect(after.data.balance.amount).toBe(before + 1500);

    const refreshed = await call<PortalStay>('GET', `${testApp.baseUrl}/public/stay/${token}`);
    expect(refreshed.data.offers[0]?.sold).toBe(true);
    expect(refreshed.data.purchases.map((p) => p.name)).toEqual(['Colazione in camera']);

    const again = await call<{ code?: string }>('POST', `${testApp.baseUrl}/public/stay/${token}/upsells`, {
      offerId: breakfastId
    });
    expect(again.status).toBe(409);
    expect(again.data.code).toBe('OFFER_ALREADY_SOLD');
  });

  it('never sells an offer of another tenant and validates the payload', async () => {
    const foreign = await call<{ code?: string }>('POST', `${testApp.baseUrl}/public/stay/${token}/upsells`, {
      offerId: foreignOfferId
    });
    expect(foreign.status).toBe(404);

    const invalid = await call('POST', `${testApp.baseUrl}/public/stay/${token}/upsells`, { offerId: 'not-a-uuid' });
    expect(invalid.status).toBe(422);

    const unknown = await call(
      'POST',
      `${testApp.baseUrl}/public/stay/00000000-0000-4000-8000-000000000000/upsells`,
      { offerId: breakfastId }
    );
    expect(unknown.status).toBe(404);
  });
});
