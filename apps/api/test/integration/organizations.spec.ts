/**
 * Organizations over properties (T4.3, DEC-19/20/21/22, option B).
 * The invariant under test: no property enters an organization without a consent
 * code issued by that property's admin, and the consolidated view only ever shows
 * granted properties.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { bootApp, shutdownApp, type TestApp } from './app';
import { ApiClient } from './index';

interface Org {
  id: string;
  name: string;
  role: string;
}

describe('organizations over properties (T4.3)', () => {
  let testApp: TestApp;
  let hotelA: ApiClient;
  let hotelB: ApiClient;
  let outsider: ApiClient;
  let slugB: string;
  let orgId: string;

  beforeAll(async () => {
    testApp = await bootApp();

    hotelA = new ApiClient(testApp.baseUrl);
    const a = await hotelA.createTenant({
      name: 'Catena Nord',
      timezone: 'Europe/Rome',
      adminEmail: 'catena@e2e.test',
      adminPassword: 'supersecret1',
      adminName: 'Catena Admin'
    });
    hotelA.setToken(a.data.token);

    hotelB = new ApiClient(testApp.baseUrl);
    const b = await hotelB.createTenant({
      name: 'Hotel Sud',
      timezone: 'Europe/Rome',
      adminEmail: 'sud@e2e.test',
      adminPassword: 'supersecret1',
      adminName: 'Sud Admin'
    });
    hotelB.setToken(b.data.token);
    slugB = b.data.slug;

    const room = await hotelB.createRoom({ name: 'Doppia Sud', baseRate: { amount: 9000, currency: 'EUR' } });
    await hotelB.createReservation({ roomId: room.data.id, guestName: 'Ospite Sud', checkIn: '2027-02-01', checkOut: '2027-02-03' });

    outsider = new ApiClient(testApp.baseUrl);
    const c = await outsider.createTenant({
      name: 'Hotel Estraneo',
      timezone: 'Europe/Rome',
      adminEmail: 'estraneo@e2e.test',
      adminPassword: 'supersecret1',
      adminName: 'Estraneo Admin'
    });
    outsider.setToken(c.data.token);
  }, 240_000);

  afterAll(async () => {
    await shutdownApp(testApp);
  }, 120_000);

  it('creates an organization and makes the creator org_admin', async () => {
    const created = await hotelA.raw<Org>('POST', '/organizations', { name: 'Gruppo Nord' });
    expect(created.status).toBe(201);
    expect(created.data.role).toBe('org_admin');
    orgId = created.data.id;

    const mine = await hotelA.raw<Org[]>('GET', '/organizations');
    expect(mine.data.map((o) => o.id)).toContain(orgId);
  });

  it('refuses to attach a property without a consent code issued by that property', async () => {
    const wrong = await hotelA.raw('POST', `/organizations/${orgId}/grants`, { slug: slugB, consentCode: 'DEADBEEF00' });
    expect(wrong.status).toBe(409);
    expect(ApiClient.errorOf(wrong).code).toBe('CONSENT_INVALID');

    const unknown = await hotelA.raw('POST', `/organizations/${orgId}/grants`, { slug: 'non-esiste', consentCode: 'DEADBEEF00' });
    expect(unknown.status).toBe(404);
  });

  it('grants a property with its consent code and consolidates only granted ones', async () => {
    const consent = await hotelB.raw<{ code: string }>('POST', '/organizations/consent-code');
    expect(consent.status).toBe(201);
    expect(consent.data.code).toHaveLength(10);

    const grant = await hotelA.raw<{ slug: string }>('POST', `/organizations/${orgId}/grants`, {
      slug: slugB,
      consentCode: consent.data.code
    });
    expect(grant.status).toBe(201);
    expect(grant.data.slug).toBe(slugB);

    // The same code cannot be reused.
    const reuse = await hotelA.raw('POST', `/organizations/${orgId}/grants`, { slug: slugB, consentCode: consent.data.code });
    expect([409]).toContain(reuse.status);

    const overview = await hotelA.raw<{ slug: string; rooms: number; revenue30d: { amount: number } }[]>(
      'GET',
      `/organizations/${orgId}/overview`
    );
    expect(overview.status).toBe(200);
    expect(overview.data).toHaveLength(1);
    expect(overview.data[0]!.slug).toBe(slugB);
    expect(overview.data[0]!.rooms).toBe(1);
    expect(overview.data[0]!.revenue30d.amount).toBeGreaterThan(0);

    const audit = await hotelB.raw<{ action: string }[]>('GET', '/audit?entityType=tenant&limit=50');
    expect(audit.data.map((e) => e.action)).toContain('organization.property_granted');
    const reads = await hotelB.raw<{ action: string }[]>('GET', '/audit?entityType=tenant&limit=50');
    expect(reads.data.map((e) => e.action)).toContain('organization.overview_read');
  });

  it('keeps non-members and other organisations out', async () => {
    const foreign = await outsider.raw('GET', `/organizations/${orgId}/overview`);
    expect(foreign.status).toBe(403);

    const foreignList = await outsider.raw<Org[]>('GET', '/organizations');
    expect(foreignList.data).toEqual([]);

    const foreignGrant = await outsider.raw('POST', `/organizations/${orgId}/grants`, { slug: slugB, consentCode: 'DEADBEEF00' });
    expect(foreignGrant.status).toBe(403);
  });

  it('stops aggregating a property after revocation', async () => {
    const grantList = await hotelA.raw<{ tenantId: string }[]>('GET', `/organizations/${orgId}/overview`);
    expect(grantList.data).toHaveLength(1);
    const tenantId = grantList.data[0]!.tenantId;

    const revoked = await hotelA.raw('DELETE', `/organizations/${orgId}/grants/${tenantId}`);
    expect(revoked.status).toBe(200);

    const after = await hotelA.raw<unknown[]>('GET', `/organizations/${orgId}/overview`);
    expect(after.data).toEqual([]);

    // Revoking again is a 404, not a silent success.
    const again = await hotelA.raw('DELETE', `/organizations/${orgId}/grants/${tenantId}`);
    expect(again.status).toBe(404);
  });
});
