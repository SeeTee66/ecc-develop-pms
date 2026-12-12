/**
 * Staff users (FR-25-02, partial): an administrator creates the property accounts,
 * GET /me exposes the role's permission keys so the shell can hide what the role
 * cannot use (spec §2.2, UX-01), and the server refuses the operation anyway.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { bootApp, shutdownApp, type TestApp } from './app';
import { ApiClient } from './index';

describe('staff users (FR-25-02)', () => {
  let testApp: TestApp;
  let admin: ApiClient;
  let other: ApiClient;

  beforeAll(async () => {
    testApp = await bootApp();
    admin = new ApiClient(testApp.baseUrl);
    const tenant = await admin.createTenant({
      name: 'Hotel Utenti',
      timezone: 'Europe/Rome',
      adminEmail: 'users-admin@e2e.test',
      adminPassword: 'supersecret1',
      adminName: 'Users Admin'
    });
    admin.setToken(tenant.data.token);

    other = new ApiClient(testApp.baseUrl);
    const t2 = await other.createTenant({
      name: 'Hotel Utenti B',
      timezone: 'Europe/Rome',
      adminEmail: 'users-admin-b@e2e.test',
      adminPassword: 'supersecret1',
      adminName: 'Users Admin B'
    });
    other.setToken(t2.data.token);
  }, 240_000);

  afterAll(async () => {
    await shutdownApp(testApp);
  }, 120_000);

  it('returns the permission keys of the role on /me', async () => {
    const me = await admin.me();
    expect(me.status).toBe(200);
    expect(me.data.user.role).toBe('admin');
    expect(me.data.permissions).toContain('users.manage');
    expect(me.data.permissions).toContain('rates.list');
  });

  it('creates a housekeeping user, whose shell and API shrink to that role', async () => {
    const created = await admin.createUser({
      email: 'Pulizie@E2E.test',
      name: 'Sara Pulizie',
      role: 'housekeeping',
      password: 'pulizie-pass-1'
    });
    expect(created.status).toBe(201);
    expect(created.data.email).toBe('pulizie@e2e.test');
    expect(created.data).not.toHaveProperty('password');
    expect(created.data).not.toHaveProperty('passwordHash');

    const staff = new ApiClient(testApp.baseUrl);
    const login = await staff.login('pulizie@e2e.test', 'pulizie-pass-1');
    expect(login.status).toBe(201);
    staff.setToken(login.data.token);

    const me = await staff.me();
    expect(me.data.user.role).toBe('housekeeping');
    expect(me.data.permissions).toContain('housekeeping.read');
    expect(me.data.permissions).not.toContain('rates.list');
    expect(me.data.permissions).not.toContain('users.manage');

    expect((await staff.listUsers()).status).toBe(403);
    expect((await staff.createUser({ email: 'x@e2e.test', name: 'X', role: 'admin', password: 'whatever-1' })).status).toBe(403);
    expect((await staff.raw('GET', '/rates')).status).toBe(403);
  });

  it('lists the roster and audits the creation', async () => {
    const list = await admin.listUsers();
    expect(list.status).toBe(200);
    expect(list.data.map((u) => u.email)).toContain('pulizie@e2e.test');

    const audit = await admin.raw<{ action: string; entityType: string }[]>('GET', '/audit?entityType=user');
    expect(audit.status).toBe(200);
    expect(audit.data.some((entry) => entry.action === 'user.created')).toBe(true);
  });

  it('refuses a duplicate e-mail and an invalid payload', async () => {
    const duplicate = await admin.createUser({ email: 'pulizie@e2e.test', name: 'Altro', role: 'reception', password: 'reception-1' });
    expect(duplicate.status).toBe(409);
    expect(ApiClient.errorOf(duplicate).code).toBe('USER_EMAIL_TAKEN');

    const short = await admin.createUser({ email: 'corta@e2e.test', name: 'Corta', role: 'reception', password: 'short' });
    expect(short.status).toBe(422);

    const unknownRole = await admin.createUser({ email: 'ruolo@e2e.test', name: 'Ruolo', role: 'ceo' as never, password: 'password-1' });
    expect(unknownRole.status).toBe(422);
  });

  it('keeps each tenant roster isolated (RLS)', async () => {
    const list = await other.listUsers();
    expect(list.status).toBe(200);
    expect(list.data.map((u) => u.email)).not.toContain('pulizie@e2e.test');

    // users.email is globally unique: the other tenant cannot steal the address.
    const stolen = await other.createUser({ email: 'pulizie@e2e.test', name: 'Furto', role: 'admin', password: 'password-1' });
    expect(stolen.status).toBe(409);
  });
});
