/**
 * Upselling (T3.6, FR-15): catalogue → sale → folio charge, once per stay, traceable.
 * Selling before arrival or without an open folio is refused, not silently skipped.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { bootApp, shutdownApp, type TestApp } from './app';
import { ApiClient } from './index';

describe('upselling (T3.6)', () => {
  let testApp: TestApp;
  let admin: ApiClient;
  let other: ApiClient;
  let roomId: string;
  let offerId: string;

  beforeAll(async () => {
    testApp = await bootApp();
    admin = new ApiClient(testApp.baseUrl);
    const tenant = await admin.createTenant({
      name: 'Hotel Upsell',
      timezone: 'Europe/Rome',
      adminEmail: 'upsell@e2e.test',
      adminPassword: 'supersecret1',
      adminName: 'Upsell Admin'
    });
    admin.setToken(tenant.data.token);

    const room = await admin.createRoom({ name: 'Doppia Upsell', baseRate: { amount: 10000, currency: 'EUR' } });
    roomId = room.data.id;

    other = new ApiClient(testApp.baseUrl);
    const t2 = await other.createTenant({
      name: 'Hotel Upsell B',
      timezone: 'Europe/Rome',
      adminEmail: 'upsell-b@e2e.test',
      adminPassword: 'supersecret1',
      adminName: 'B Admin'
    });
    other.setToken(t2.data.token);
  }, 240_000);

  afterAll(async () => {
    await shutdownApp(testApp);
  }, 120_000);

  it('creates a catalogue offer and refuses duplicates', async () => {
    const offer = await admin.raw<{ id: string; price: { amount: number }; active: boolean }>('POST', '/upsells', {
      name: 'Colazione in camera',
      description: 'Servita dalle 7 alle 10',
      price: { amount: 1500, currency: 'EUR' }
    });
    expect(offer.status).toBe(201);
    expect(offer.data.price.amount).toBe(1500);
    expect(offer.data.active).toBe(true);
    offerId = offer.data.id;

    const duplicate = await admin.raw('POST', '/upsells', { name: 'Colazione in camera', price: { amount: 1500, currency: 'EUR' } });
    expect(duplicate.status).toBe(409);
    expect(ApiClient.errorOf(duplicate).code).toBe('OFFER_EXISTS');
  });

  it('refuses to sell before the guest is in house', async () => {
    const reservation = await admin.createReservation({ roomId, guestName: 'Ugo Upsell', checkIn: '2026-12-20', checkOut: '2026-12-22' });
    await admin.updateReservationState(reservation.data.id, { to: 'confirmed', reason: 'confermata' });
    const stay = await admin.raw<{ id: string }>('POST', '/stays', { reservationId: reservation.data.id });

    const early = await admin.raw('POST', '/upsells/sell', { stayId: stay.data.id, offerId });
    expect(early.status).toBe(409);
    expect(ApiClient.errorOf(early).code).toBe('STAY_NOT_IN_HOUSE');
  });

  it('sells once, posts the charge on the folio and audits the sale', async () => {
    const reservation = await admin.createReservation({ roomId, guestName: 'Ines Upsell', checkIn: '2027-01-10', checkOut: '2027-01-12' });
    await admin.updateReservationState(reservation.data.id, { to: 'confirmed', reason: 'confermata' });
    const stay = await admin.raw<{ id: string }>('POST', '/stays', { reservationId: reservation.data.id });
    await admin.updateStayState(stay.data.id, { to: 'in_house', reason: 'check-in' });

    // No folio yet: the charge has nowhere to land.
    const noFolio = await admin.raw('POST', '/upsells/sell', { stayId: stay.data.id, offerId });
    expect(noFolio.status).toBe(409);
    expect(ApiClient.errorOf(noFolio).code).toBe('FOLIO_REQUIRED');

    const folio = await admin.openFolio(stay.data.id);
    const before = folio.data.balance.amount;

    const sale = await admin.raw<{ movementId: string; price: { amount: number } }>('POST', '/upsells/sell', {
      stayId: stay.data.id,
      offerId
    });
    expect(sale.status).toBe(201);
    expect(sale.data.price.amount).toBe(1500);
    expect(sale.data.movementId).toBeTruthy();

    const after = await admin.folioByStay(stay.data.id);
    expect(after.data.balance.amount).toBe(before + 1500);

    const again = await admin.raw('POST', '/upsells/sell', { stayId: stay.data.id, offerId });
    expect(again.status).toBe(409);
    expect(ApiClient.errorOf(again).code).toBe('OFFER_ALREADY_SOLD');

    const audit = await admin.raw<{ action: string }[]>('GET', '/audit?entityType=folio&limit=50');
    expect(audit.data.map((e) => e.action)).toContain('upsell.sold');
  });

  it('keeps catalogues apart per tenant', async () => {
    const foreign = await other.raw<unknown[]>('GET', '/upsells');
    expect(foreign.status).toBe(200);
    expect(foreign.data).toEqual([]);
  });
});
