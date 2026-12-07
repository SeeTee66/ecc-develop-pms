import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { bootApp, shutdownApp, type TestApp } from './app';
import { ApiClient } from './index';

describe('tenants (T0)', () => {
  let testApp: TestApp;
  let client: ApiClient;

  beforeAll(async () => {
    testApp = await bootApp();
    client = new ApiClient(testApp.baseUrl);
  }, 180_000);

  afterAll(async () => {
    await shutdownApp(testApp);
  }, 120_000);

  it('creates a tenant and returns an admin token', async () => {
    const res = await client.createTenant({
      name: 'Hotel Aurora',
      timezone: 'Europe/Rome',
      adminEmail: 'admin@aurora.test',
      adminPassword: 'supersecret1',
      adminName: 'Ada Admin'
    });

    expect(res.status).toBe(201);
    expect(res.data.name).toBe('Hotel Aurora');
    expect(res.data.timezone).toBe('Europe/Rome');
    // the bootstrap token is a JWT (three dot-separated segments) and works on protected routes
    expect(res.data.token.split('.')).toHaveLength(3);

    client.setToken(res.data.token);
    const rooms = await client.listRooms();
    expect(rooms.status).toBe(200);
  });

  it('rejects duplicate admin email with a domain error', async () => {
    const res = await client.createTenant({
      name: 'Hotel Aurora 2',
      timezone: 'Europe/Rome',
      adminEmail: 'admin@aurora.test',
      adminPassword: 'supersecret1',
      adminName: 'Eve Admin'
    });

    expect(res.status).toBe(409);
    const err = ApiClient.errorOf(res);
    expect(err.code).toBe('TENANT_ADMIN_EMAIL_TAKEN');
  });

  it('rejects a short admin password with a validation error', async () => {
    const res = await client.createTenant({
      name: 'Hotel Short',
      timezone: 'Europe/Rome',
      adminEmail: 'short@aurora.test',
      adminPassword: '1234567', // 8 chars < min 9
      adminName: 'Bob Admin'
    });

    expect(res.status).toBe(422);
    const err = ApiClient.errorOf(res);
    expect(err.code).toBe('VALIDATION');
  });

  it('rejects requests without a token with 401', async () => {
    const anonymous = new ApiClient(testApp.baseUrl); // no token set
    const res = await anonymous.listRooms();

    expect(res.status).toBe(401);
    const err = ApiClient.errorOf(res);
    expect(err.code).toBe('UNAUTHORIZED');
  });

  it('rejects a malformed token with 401', async () => {
    const forged = new ApiClient(testApp.baseUrl, 'not-a-jwt');
    const res = await forged.listRooms();

    expect(res.status).toBe(401);
    const err = ApiClient.errorOf(res);
    expect(err.code).toBe('UNAUTHORIZED');
  });

  it('does not expose resources belonging to another tenant', async () => {
    const ownRoom = await client.createRoom({ name: 'Private Room', baseRate: { amount: 9000, currency: 'EUR' } });
    expect(ownRoom.status).toBe(201);

    const other = await client.createTenant({
      name: 'Hotel Borealis',
      timezone: 'Europe/Rome',
      adminEmail: 'admin@borealis.test',
      adminPassword: 'supersecret1',
      adminName: 'Bob Admin'
    });
    expect(other.status).toBe(201);

    const otherClient = new ApiClient(testApp.baseUrl, other.data.token);
    const list = await otherClient.listRooms();
    expect(list.status).toBe(200);
    expect(list.data).toHaveLength(0);

    const crossTenantRead = await otherClient.getRoom(ownRoom.data.id);
    expect(crossTenantRead.status).toBe(404);
    const err = ApiClient.errorOf(crossTenantRead);
    expect(err.code).toBe('NOT_FOUND');
  });
});