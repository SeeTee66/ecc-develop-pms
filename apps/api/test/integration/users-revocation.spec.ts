/**
 * FR-25-02 / NFR-02 — revocable sessions and account lifecycle.
 *
 * The token is stateless, so the authority is the user_sessions row: logout
 * revokes the caller's session, deactivation revokes every session and blocks
 * login, and re-enabling never resurrects the old sessions. Everything runs on
 * the real API with synthetic tenants.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { bootApp, shutdownApp, type TestApp } from './app';
import { ApiClient } from './index';

describe('sessions and account lifecycle (FR-25-02)', () => {
  let testApp: TestApp;
  let admin: ApiClient;
  let other: ApiClient;
  let staffId: string;
  let managerId: string;
  let adminId: string;

  const STAFF_EMAIL = 'revoca-staff@e2e.test';
  const STAFF_PASSWORD = 'staff-pass-1';

  beforeAll(async () => {
    testApp = await bootApp();
    admin = new ApiClient(testApp.baseUrl);
    const tenant = await admin.createTenant({
      name: 'Hotel Sessioni',
      timezone: 'Europe/Rome',
      adminEmail: 'sessioni-admin@e2e.test',
      adminPassword: 'supersecret1',
      adminName: 'Admin Sessioni'
    });
    admin.setToken(tenant.data.token);
    adminId = (await admin.me()).data.user.id;

    const staff = await admin.createUser({
      email: STAFF_EMAIL,
      name: 'Staff Revoca',
      role: 'reception',
      password: STAFF_PASSWORD
    });
    expect(staff.status).toBe(201);
    staffId = staff.data.id;
    expect(staff.data.status).toBe('active');

    const manager = await admin.createUser({
      email: 'revoca-manager@e2e.test',
      name: 'Manager Revoca',
      role: 'duty_manager',
      password: 'manager-pass-1'
    });
    expect(manager.status).toBe(201);
    managerId = manager.data.id;

    other = new ApiClient(testApp.baseUrl);
    const t2 = await other.createTenant({
      name: 'Hotel Sessioni B',
      timezone: 'Europe/Rome',
      adminEmail: 'sessioni-admin-b@e2e.test',
      adminPassword: 'supersecret1',
      adminName: 'Admin Sessioni B'
    });
    other.setToken(t2.data.token);
  }, 240_000);

  afterAll(async () => {
    await shutdownApp(testApp);
  }, 120_000);

  it('logout revokes the session immediately and a new login opens a new one', async () => {
    const staff = new ApiClient(testApp.baseUrl);
    const login = await staff.login(STAFF_EMAIL, STAFF_PASSWORD);
    expect(login.status).toBe(201);
    staff.setToken(login.data.token);
    expect((await staff.me()).status).toBe(200);

    const out = await staff.logout();
    expect(out.status).toBe(200);
    expect(out.data.status).toBe('revoked');

    const after = await staff.me();
    expect(after.status).toBe(401);
    expect(ApiClient.errorOf(after).code).toBe('SESSION_REVOKED');

    // A fresh login is independent of the revoked one.
    const again = await staff.login(STAFF_EMAIL, STAFF_PASSWORD);
    expect(again.status).toBe(201);
    staff.setToken(again.data.token);
    expect((await staff.me()).status).toBe(200);

    const audit = await admin.raw<{ action: string; reason: string | null }[]>('GET', '/audit?entityType=user');
    expect(audit.data.some((e) => e.action === 'user.session_revoked' && e.reason === 'logout')).toBe(true);
  });

  it('disabling an account revokes its sessions, blocks login, and re-enabling needs a new login', async () => {
    const staff = new ApiClient(testApp.baseUrl);
    const login = await staff.login(STAFF_EMAIL, STAFF_PASSWORD);
    staff.setToken(login.data.token);
    expect((await staff.me()).status).toBe(200);

    const disabled = await admin.setUserStatus(staffId, { status: 'disabled', reason: 'fine rapporto operatore' });
    expect(disabled.status).toBe(200);
    expect(disabled.data.status).toBe('disabled');

    // The already-issued token dies with the account.
    const killed = await staff.me();
    expect(killed.status).toBe(401);
    expect(ApiClient.errorOf(killed).code).toBe('USER_DISABLED');

    // Correct credentials are refused with an explicit state, not "invalid".
    const refused = await new ApiClient(testApp.baseUrl).login(STAFF_EMAIL, STAFF_PASSWORD);
    expect(refused.status).toBe(403);
    expect(ApiClient.errorOf(refused).code).toBe('ACCOUNT_DISABLED');

    const roster = await admin.listUsers();
    expect(roster.data.find((u) => u.id === staffId)?.status).toBe('disabled');

    const enabled = await admin.setUserStatus(staffId, { status: 'active', reason: 'rientro in servizio' });
    expect(enabled.status).toBe(200);
    expect(enabled.data.status).toBe('active');

    // Reactivation restores the account but not the dead session.
    const stillDead = await staff.me();
    expect(stillDead.status).toBe(401);
    expect(ApiClient.errorOf(stillDead).code).toBe('SESSION_REVOKED');

    const fresh = new ApiClient(testApp.baseUrl);
    const relogin = await fresh.login(STAFF_EMAIL, STAFF_PASSWORD);
    expect(relogin.status).toBe(201);
    fresh.setToken(relogin.data.token);
    expect((await fresh.me()).status).toBe(200);

    const audit = await admin.raw<{ action: string; entityId: string }[]>('GET', '/audit?entityType=user');
    expect(audit.data.some((e) => e.action === 'user.disabled' && e.entityId === staffId)).toBe(true);
    expect(audit.data.some((e) => e.action === 'user.enabled' && e.entityId === staffId)).toBe(true);
  });

  it('refuses self-disable, non-managers, foreign tenants and invalid payloads', async () => {
    const self = await admin.setUserStatus(adminId, { status: 'disabled', reason: 'prova autodisattivazione' });
    expect(self.status).toBe(409);
    expect(ApiClient.errorOf(self).code).toBe('USER_SELF_DISABLE');

    const manager = new ApiClient(testApp.baseUrl);
    const login = await manager.login('revoca-manager@e2e.test', 'manager-pass-1');
    manager.setToken(login.data.token);
    expect((await manager.listUsers()).status).toBe(200); // users.read is allowed
    const forbidden = await manager.setUserStatus(managerId, { status: 'disabled', reason: 'prova permesso' });
    expect(forbidden.status).toBe(403);

    // Another tenant cannot see (or touch) the account: RLS answers 404, no leak.
    const foreign = await other.setUserStatus(staffId, { status: 'disabled', reason: 'tentativo estraneo' });
    expect(foreign.status).toBe(404);

    const missingReason = await admin.setUserStatus(staffId, { status: 'disabled' } as never);
    expect(missingReason.status).toBe(422);
    const badStatus = await admin.setUserStatus(staffId, { status: 'paused' as never, reason: 'valore ignoto' });
    expect(badStatus.status).toBe(422);
    const unknown = await admin.setUserStatus('00000000-0000-4000-8000-000000000000', {
      status: 'disabled',
      reason: 'utente inesistente'
    });
    expect(unknown.status).toBe(404);
  });

  it('is idempotent on a repeated status and audits it once', async () => {
    const first = await admin.setUserStatus(managerId, { status: 'disabled', reason: 'turno sospeso' });
    expect(first.status).toBe(200);
    const second = await admin.setUserStatus(managerId, { status: 'disabled', reason: 'turno sospeso' });
    expect(second.status).toBe(200);
    expect(second.data.status).toBe('disabled');

    const audit = await admin.raw<{ action: string; entityId: string }[]>('GET', '/audit?entityType=user');
    const disableRows = audit.data.filter((e) => e.action === 'user.disabled' && e.entityId === managerId);
    expect(disableRows).toHaveLength(1);
  });
});
