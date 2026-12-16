/**
 * Google Hotel Prices pull feed (T2.2d): prices come from the same quote loader as
 * the front desk, and a room that is booked in the window is reported unavailable
 * instead of being sold twice.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { bootApp, shutdownApp, type TestApp } from './app';
import { ApiClient } from './index';

describe('Google feed', () => {
  let testApp: TestApp;
  let admin: ApiClient;
  let token: string;
  let roomA: string;
  let roomB: string;

  beforeAll(async () => {
    testApp = await bootApp();
    admin = new ApiClient(testApp.baseUrl);
    const tenant = await admin.createTenant({
      name: 'Hotel Google',
      timezone: 'Europe/Rome',
      adminEmail: 'google-admin@e2e.test',
      adminPassword: 'supersecret1',
      adminName: 'Google Admin'
    });
    admin.setToken(tenant.data.token);
    roomA = (await admin.createRoom({ name: '301', baseRate: { amount: 12000, currency: 'EUR' } })).data.id;
    roomB = (await admin.createRoom({ name: '302', baseRate: { amount: 15000, currency: 'EUR' } })).data.id;

    const created = await admin.raw<{ pricesPath: string; metadataPath: string }>('POST', '/google/feeds', {
      propertyId: 'hotel_test_001',
      label: 'Google Hotel Ads'
    });
    expect(created.status).toBe(201);
    token = created.data.pricesPath.match(/\/public\/google\/([a-f0-9]{48})\//)![1]!;
  }, 240_000);

  afterAll(async () => {
    await shutdownApp(testApp);
  }, 120_000);

  it('publishes Google-shaped prices for the requested itinerary', async () => {
    const res = await fetch(`${testApp.baseUrl}/public/google/${token}/prices.xml?checkin=2027-06-10&nights=2`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('xml');
    const xml = await res.text();
    expect(xml).toContain('<Transaction');
    expect(xml).toContain('<Property>hotel_test_001</Property>');
    expect(xml).toContain('<Baserate currency="EUR">240.00</Baserate>');
    expect(xml).toContain('<Baserate currency="EUR">300.00</Baserate>');
    expect(xml).toContain('<Nights>2</Nights>');
  });

  it('reports a booked room as unavailable instead of pricing it', async () => {
    await admin.createReservation({ roomId: roomA, checkIn: '2027-06-10', checkOut: '2027-06-12', guestName: 'Cliente Diretto' });

    const res = await fetch(`${testApp.baseUrl}/public/google/${token}/prices.xml?checkin=2027-06-10&nights=2`);
    const xml = await res.text();
    const unavailable = xml.split('<Result>').find((chunk) => chunk.includes(`<RoomID>${roomA}</RoomID>`));
    expect(unavailable).toContain('<NoVacancy/>');
    const free = xml.split('<Result>').find((chunk) => chunk.includes(`<RoomID>${roomB}</RoomID>`));
    expect(free).toContain('<Baserate');
  });

  it('serves room metadata for the property', async () => {
    const res = await fetch(`${testApp.baseUrl}/public/google/${token}/metadata.xml`);
    expect(res.status).toBe(200);
    const xml = await res.text();
    expect(xml).toContain('<PropertyDataSet>');
    expect(xml).toContain(`<RoomID>${roomA}</RoomID>`);
    expect(xml).toContain('<Text text="301" language="it"/>');
  });

  it('rejects unknown tokens and invalid itineraries', async () => {
    const unknown = await fetch(`${testApp.baseUrl}/public/google/${'0'.repeat(48)}/prices.xml?checkin=2027-06-10&nights=2`);
    expect(unknown.status).toBe(404);

    const invalid = await fetch(`${testApp.baseUrl}/public/google/${token}/prices.xml?checkin=2027-06-10&nights=99`);
    expect(invalid.status).toBe(422);
  });
});
