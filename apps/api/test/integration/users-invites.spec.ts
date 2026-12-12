/**
 * FR-25-02 — staff invitations.
 *
 * The administrator invites identity + role; the invitee chooses the password
 * through a one-time link. The token is stored only as SHA-256, expires, can be
 * revoked, and a used or revoked link can never create a second account.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Pool } from 'pg';

import { bootApp, shutdownApp, type TestApp } from './app';
import { ApiClient } from './index';
import { PG_POOL } from '../../src/db/db.module';

describe('staff invitations (FR-25-02)', () => {
  let testApp: TestApp;
  let admin: ApiClient;
  let other: ApiClient;
  let pool: Pool;

  beforeAll(async () => {
    testApp = await bootApp();
    pool = testApp.app.get<Pool>(PG_POOL);
    admin = new ApiClient(testApp.baseUrl);
    const tenant = await admin.createTenant({
      name: 'Hotel Inviti',
      timezone: 'Europe/Rome',
      adminEmail: 'inviti-admin@e2e.test',
      adminPassword: 'supersecret1',
      adminName: 'Admin Inviti'
    });
    admin.setToken(tenant.data.token);

    other = new ApiClient(testApp.baseUrl);
    const t2 = await other.createTenant({
      name: 'Hotel Inviti B',
      timezone: 'Europe/Rome',
      adminEmail: 'inviti-admin-b@e2e.test',
      adminPassword: 'supersecret1',
      adminName: 'Admin Inviti B'
    });
    other.setToken(t2.data.token);
  }, 240_000);

  afterAll(async () => {
    await shutdownApp(testApp);
  }, 120_000);

  it('creates a pending invite, sends the email (sandbox) and returns the acceptance path', async () => {
    const created = await admin.createInvite({
      email: 'Nuovo.Collaboratore@E2E.test',
      name: 'Nuovo Collaboratore',
      role: 'reception'
    });
    expect(created.status).toBe(201);
    expect(created.data.email).toBe('nuovo.collaboratore@e2e.test');
    expect(created.data.status).toBe('pending');
    expect(created.data.acceptPath.startsWith('/invite/')).toBe(true);
    // The token is long and random; nothing else is echoed.
    expect(created.data.acceptPath.length).toBeGreaterThan(30);
    expect(created.data).not.toHaveProperty('token');
    expect(created.data).not.toHaveProperty('tokenHash');

    const emails = await admin.raw<{ kind: string; recipient: string; status: string }[]>('GET', '/emails');
    expect(emails.status).toBe(200);
    expect(
      emails.data.some((m) => m.kind === 'staff_invite' && m.recipient === 'nuovo.collaboratore@e2e.test')
    ).toBe(true);
  });

  it('accepts the invite once and the person can log in with the chosen password', async () => {
    const created = await admin.createInvite({
      email: 'accetta.me@e2e.test',
      name: 'Accetta Me',
      role: 'duty_manager'
    });
    expect(created.status).toBe(201);
    const token = created.data.acceptPath.replace('/invite/', '');

    const accepted = await new ApiClient(testApp.baseUrl).acceptInvite(token, { password: 'scelta-da-me-1' });
    expect(accepted.status).toBe(201);
    expect(accepted.data.user.email).toBe('accetta.me@e2e.test');
    expect(accepted.data.user.role).toBe('duty_manager');
    expect(accepted.data.user.status).toBe('active');

    const login = await new ApiClient(testApp.baseUrl).login('accetta.me@e2e.test', 'scelta-da-me-1');
    expect(login.status).toBe(201);

    // Single use: the same link cannot create a second account.
    const reused = await new ApiClient(testApp.baseUrl).acceptInvite(token, { password: 'seconda-pass-1' });
    expect(reused.status).toBe(409);
    expect(ApiClient.errorOf(reused).code).toBe('INVITE_USED');

    const roster = await admin.listUsers();
    expect(roster.data.filter((u) => u.email === 'accetta.me@e2e.test')).toHaveLength(1);

    const invites = await admin.listInvites();
    expect(invites.data.find((i) => i.email === 'accetta.me@e2e.test')?.status).toBe('accepted');
  });

  it('refuses an expired invite and a revoked one', async () => {
    const expiring = await admin.createInvite({ email: 'scaduto@e2e.test', name: 'Scaduto', role: 'reception' });
    const expiringToken = expiring.data.acceptPath.replace('/invite/', '');
    // Age the invite past its deadline through the admin pool (no clock override for invites).
    await pool.query("update user_invites set expires_at = now() - interval '1 hour' where id = $1", [expiring.data.id]);

    const expired = await new ApiClient(testApp.baseUrl).acceptInvite(expiringToken, { password: 'troppo-tardi-1' });
    expect(expired.status).toBe(409);
    expect(ApiClient.errorOf(expired).code).toBe('INVITE_EXPIRED');

    const toRevoke = await admin.createInvite({ email: 'annullato@e2e.test', name: 'Annullato', role: 'reception' });
    const revoked = await admin.revokeInvite(toRevoke.data.id);
    expect(revoked.status).toBe(200);
    expect(revoked.data.status).toBe('revoked');

    const token = toRevoke.data.acceptPath.replace('/invite/', '');
    const refused = await new ApiClient(testApp.baseUrl).acceptInvite(token, { password: 'non-puo-entrare-1' });
    expect(refused.status).toBe(409);
    expect(ApiClient.errorOf(refused).code).toBe('INVITE_REVOKED');

    // Revoking twice is a 404: there is no pending invite left.
    expect((await admin.revokeInvite(toRevoke.data.id)).status).toBe(404);
  });

  it('supersedes a previous pending invite for the same address', async () => {
    const first = await admin.createInvite({ email: 'doppio@e2e.test', name: 'Primo Invito', role: 'reception' });
    const second = await admin.createInvite({ email: 'doppio@e2e.test', name: 'Secondo Invito', role: 'reception' });
    expect(second.status).toBe(201);

    const invites = await admin.listInvites();
    const mine = invites.data.filter((i) => i.email === 'doppio@e2e.test');
    expect(mine.filter((i) => i.status === 'pending')).toHaveLength(1);
    expect(mine.find((i) => i.id === first.data.id)?.status).toBe('revoked');

    // Only the newest link works.
    const oldToken = first.data.acceptPath.replace('/invite/', '');
    const oldTry = await new ApiClient(testApp.baseUrl).acceptInvite(oldToken, { password: 'vecchio-link-1' });
    expect(oldTry.status).toBe(409);
    expect(ApiClient.errorOf(oldTry).code).toBe('INVITE_REVOKED');
  });

  it('refuses unknown tokens, existing emails, invalid payloads and foreign tenants', async () => {
    const unknown = await new ApiClient(testApp.baseUrl).acceptInvite('token-inesistente-lungo-abc', { password: 'password-1' });
    expect(unknown.status).toBe(404);
    expect(ApiClient.errorOf(unknown).code).toBe('INVITE_INVALID');

    const shortPassword = await admin.createInvite({ email: 'corta@e2e.test', name: 'Corta', role: 'reception' });
    const shortToken = shortPassword.data.acceptPath.replace('/invite/', '');
    const short = await new ApiClient(testApp.baseUrl).acceptInvite(shortToken, { password: 'corta' } as never);
    expect(short.status).toBe(422);

    const duplicate = await admin.createInvite({ email: 'inviti-admin@e2e.test', name: 'Titolare', role: 'admin' });
    expect(duplicate.status).toBe(409);
    expect(ApiClient.errorOf(duplicate).code).toBe('USER_EMAIL_TAKEN');

    const badRole = await admin.createInvite({ email: 'ruolo@e2e.test', name: 'Ruolo', role: 'ceo' as never });
    expect(badRole.status).toBe(422);

    const created = await admin.createInvite({ email: 'rlstest@e2e.test', name: 'Isolamento', role: 'reception' });
    const foreignList = await other.listInvites();
    expect(foreignList.data.map((i) => i.email)).not.toContain('rlstest@e2e.test');
    expect((await other.revokeInvite(created.data.id)).status).toBe(404);

    // A role without users.manage cannot invite.
    const housekeeping = await admin.createUser({
      email: 'hk-inviti@e2e.test',
      name: 'HK Inviti',
      role: 'housekeeping',
      password: 'hk-pass-1'
    });
    expect(housekeeping.status).toBe(201);
    const staff = new ApiClient(testApp.baseUrl);
    const login = await staff.login('hk-inviti@e2e.test', 'hk-pass-1');
    staff.setToken(login.data.token);
    const forbidden = await staff.createInvite({ email: 'x@e2e.test', name: 'X', role: 'reception' });
    expect(forbidden.status).toBe(403);
  });
});
