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

  it('revokes a single session of a colleague without disabling the account', async () => {
    const first = new ApiClient(testApp.baseUrl);
    const login1 = await first.login(STAFF_EMAIL, STAFF_PASSWORD);
    first.setToken(login1.data.token);
    expect((await first.me()).status).toBe(200);
    const second = new ApiClient(testApp.baseUrl);
    const login2 = await second.login(STAFF_EMAIL, STAFF_PASSWORD);
    second.setToken(login2.data.token);
    expect((await second.me()).status).toBe(200);

    const sessions = await admin.listUserSessions(staffId);
    expect(sessions.status).toBe(200);
    const active = sessions.data.filter((s) => s.status === 'active');
    expect(active.length).toBeGreaterThanOrEqual(2);

    const target = active[0]!;
    const revoked = await admin.revokeUserSessions(staffId, { reason: 'dispositivo smarrito', sessionId: target.id });
    expect(revoked.status).toBe(201);
    expect(revoked.data.revoked).toBe(1);
    expect(revoked.data.sessionIds).toEqual([target.id]);

    // Exactly one of the two open sessions died; the other keeps working.
    const one = await first.me();
    const two = await second.me();
    const dead = [one, two].filter((r) => r.status === 401);
    expect(dead).toHaveLength(1);
    expect(ApiClient.errorOf(dead[0]!).code).toBe('SESSION_REVOKED');
    expect([one, two].filter((r) => r.status === 200)).toHaveLength(1);

    // The account itself is untouched: a fresh login works.
    expect((await admin.listUsers()).data.find((u) => u.id === staffId)?.status).toBe('active');
    const fresh = new ApiClient(testApp.baseUrl);
    expect((await fresh.login(STAFF_EMAIL, STAFF_PASSWORD)).status).toBe(201);

    const after = await admin.listUserSessions(staffId);
    const deadRow = after.data.find((s) => s.id === target.id);
    expect(deadRow?.status).toBe('revoked');
    expect(deadRow?.revokedAt).toBeTruthy();

    // A second attempt is explicit, not a silent no-op.
    const again = await admin.revokeUserSessions(staffId, { reason: 'dispositivo smarrito', sessionId: target.id });
    expect(again.status).toBe(409);
    expect(ApiClient.errorOf(again).code).toBe('SESSION_ALREADY_REVOKED');

    const audit = await admin.raw<{ action: string; entityId: string; reason: string | null }[]>('GET', '/audit?entityType=user');
    expect(
      audit.data.some(
        (e) => e.action === 'user.session_revoked' && e.entityId === staffId && (e.reason ?? '').startsWith('admin: dispositivo smarrito')
      )
    ).toBe(true);
  });

  it('revokes every live session of a colleague and guards permissions and tenant', async () => {
    const staff = new ApiClient(testApp.baseUrl);
    const login = await staff.login(STAFF_EMAIL, STAFF_PASSWORD);
    staff.setToken(login.data.token);
    expect((await staff.me()).status).toBe(200);

    const manager = await admin.createUser({
      email: 'revoca-sessioni-manager@e2e.test',
      name: 'Manager Sessioni',
      role: 'duty_manager',
      password: 'manager-sessioni-1'
    });
    expect(manager.status).toBe(201);
    const managerClient = new ApiClient(testApp.baseUrl);
    const managerLogin = await managerClient.login('revoca-sessioni-manager@e2e.test', 'manager-sessioni-1');
    managerClient.setToken(managerLogin.data.token);

    // users.read sees the sessions, users.manage is what revokes them.
    expect((await managerClient.listUserSessions(staffId)).status).toBe(200);
    const forbidden = await managerClient.revokeUserSessions(staffId, { reason: 'tentativo direttore' });
    expect(forbidden.status).toBe(403);

    // Another tenant sees nothing and cannot touch the sessions: RLS answers 404.
    expect((await other.listUserSessions(staffId)).status).toBe(404);
    const foreign = await other.revokeUserSessions(staffId, { reason: 'tentativo estraneo' });
    expect(foreign.status).toBe(404);

    // Payload validation and unknown ids.
    expect((await admin.revokeUserSessions(staffId, {} as never)).status).toBe(422);
    expect((await admin.revokeUserSessions(staffId, { reason: 'sessione ignota', sessionId: '00000000-0000-4000-8000-000000000000' })).status).toBe(404);
    expect((await admin.revokeUserSessions('00000000-0000-4000-8000-000000000000', { reason: 'utente ignoto' })).status).toBe(404);

    const all = await admin.revokeUserSessions(staffId, { reason: 'chiusura turno condiviso' });
    expect(all.status).toBe(201);
    expect(all.data.revoked).toBeGreaterThanOrEqual(1);
    expect(all.data.sessionIds.length).toBe(all.data.revoked);

    const killed = await staff.me();
    expect(killed.status).toBe(401);
    expect(ApiClient.errorOf(killed).code).toBe('SESSION_REVOKED');

    // Nothing left to revoke: zero, and no second audit row.
    const none = await admin.revokeUserSessions(staffId, { reason: 'nessuna sessione viva' });
    expect(none.data.revoked).toBe(0);

    const live = (await admin.listUserSessions(staffId)).data.filter((s) => s.status === 'active');
    expect(live).toHaveLength(0);

    const audit = await admin.raw<{ action: string; entityId: string }[]>('GET', '/audit?entityType=user');
    expect(audit.data.some((e) => e.action === 'user.sessions_revoked' && e.entityId === staffId)).toBe(true);
  });
});
