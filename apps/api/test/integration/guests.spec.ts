/**
 * Guest registry (T3.1, FR-11): profiles, marketing consent as evidence, GDPR
 * erasure that keeps the stay history, and automatic linking from a reservation.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { bootApp, shutdownApp, type TestApp } from './app';
import { ApiClient } from './index';

describe('guest registry (T3.1)', () => {
  let testApp: TestApp;
  let admin: ApiClient;
  let other: ApiClient;
  let roomId: string;

  beforeAll(async () => {
    testApp = await bootApp();
    admin = new ApiClient(testApp.baseUrl);
    const tenant = await admin.createTenant({
      name: 'Hotel Ospiti',
      timezone: 'Europe/Rome',
      adminEmail: 'guests@e2e.test',
      adminPassword: 'supersecret1',
      adminName: 'Guest Admin'
    });
    admin.setToken(tenant.data.token);
    const room = await admin.createRoom({ name: 'Doppia Ospiti', baseRate: { amount: 10000, currency: 'EUR' } });
    roomId = room.data.id;

    other = new ApiClient(testApp.baseUrl);
    const t2 = await other.createTenant({
      name: 'Hotel Ospiti B',
      timezone: 'Europe/Rome',
      adminEmail: 'guests-b@e2e.test',
      adminPassword: 'supersecret1',
      adminName: 'B Admin'
    });
    other.setToken(t2.data.token);
  }, 240_000);

  afterAll(async () => {
    await shutdownApp(testApp);
  }, 120_000);

  it('creates a guest profile and refuses a duplicate e-mail (case-insensitive)', async () => {
    const guest = await admin.createGuest({ firstName: 'Lucia', lastName: 'Bianchi', email: 'Lucia@Example.com' });
    expect(guest.status).toBe(201);
    expect(guest.data.email).toBe('lucia@example.com');
    expect(guest.data.marketingConsent).toBe(false);

    const duplicate = await admin.createGuest({ firstName: 'Altra', lastName: 'Lucia', email: 'lucia@example.com' });
    expect(duplicate.status).toBe(409);
    expect(ApiClient.errorOf(duplicate).code).toBe('GUEST_EXISTS');
  });

  it('records consent with source and clears it on withdrawal', async () => {
    const guest = await admin.createGuest({ firstName: 'Marco', lastName: 'Rossi', email: 'marco.rossi@example.com' });
    const granted = await admin.setGuestConsent(guest.data.id, true);
    expect(granted.data.marketingConsent).toBe(true);
    expect(granted.data.consentSource).toBe('reception');
    expect(granted.data.consentAt).not.toBeNull();

    const withdrawn = await admin.setGuestConsent(guest.data.id, false);
    expect(withdrawn.data.marketingConsent).toBe(false);
    expect(withdrawn.data.consentAt).toBeNull();

    const audit = await admin.raw<{ action: string }[]>('GET', '/audit?entityType=guest&limit=50');
    expect(audit.data.map((e) => e.action)).toEqual(expect.arrayContaining(['guest.consent_granted', 'guest.consent_withdrawn']));
  });

  it('links a reservation to the guest registry by e-mail', async () => {
    const reservation = await admin.createReservation({
      roomId,
      guestName: 'Lucia Bianchi',
      guestEmail: 'lucia@example.com',
      checkIn: '2026-08-01',
      checkOut: '2026-08-03'
    });
    expect(reservation.status).toBe(201);
    expect(reservation.data.guestId).toBeTruthy();

    const guests = await admin.listGuests('lucia');
    expect(guests.data).toHaveLength(1);
    expect(guests.data[0]?.id).toBe(reservation.data.guestId);
  });

  it('anonymises on GDPR request but keeps the stay history', async () => {
    const guests = await admin.listGuests('lucia');
    const id = guests.data[0]!.id;
    const erased = await admin.anonymiseGuest(id);
    expect(erased.status).toBe(200);
    expect(erased.data.email).toBeNull();
    expect(erased.data.firstName).toBe('Ospite');
    expect(erased.data.marketingConsent).toBe(false);
    expect(erased.data.anonymisedAt).not.toBeNull();

    const reservations = await admin.raw<{ id: string; guestName: string }[]>('GET', '/reservations');
    expect(reservations.data.some((r) => r.guestName === 'Lucia Bianchi')).toBe(true); // stay history kept
    const visible = await admin.listGuests();
    expect(visible.data.some((g) => g.id === id)).toBe(false); // hidden from the default list
  });

  it('keeps registries apart per tenant', async () => {
    const foreign = await other.listGuests();
    expect(foreign.status).toBe(200);
    expect(foreign.data).toEqual([]);
  });
});
