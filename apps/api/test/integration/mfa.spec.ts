/**
 * MFA TOTP (FR-25-02, NFR-02): password alone must not issue a session once the
 * factor is active; enrolment proves the authenticator before activation; recovery
 * codes are single use; disabling needs the password.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { bootApp, shutdownApp, type TestApp } from './app';
import { ApiClient } from './index';
import { totpCode } from '../../src/auth/totp';

describe('MFA TOTP', () => {
  let testApp: TestApp;
  let admin: ApiClient;
  let email: string;
  let password: string;
  let secret: string;
  let recovery: string[];

  beforeAll(async () => {
    testApp = await bootApp();
    admin = new ApiClient(testApp.baseUrl);
    email = 'mfa-admin@e2e.test';
    password = 'supersecret1';
    const tenant = await admin.createTenant({
      name: 'Hotel MFA',
      timezone: 'Europe/Rome',
      adminEmail: email,
      adminPassword: password,
      adminName: 'MFA Admin'
    });
    admin.setToken(tenant.data.token);
  }, 240_000);

  afterAll(async () => {
    await shutdownApp(testApp);
  }, 120_000);

  it('starts disabled and enrols in two steps', async () => {
    const before = await admin.raw<{ enabled: boolean }>('GET', '/auth/mfa/status');
    expect(before.status).toBe(200);
    expect(before.data.enabled).toBe(false);

    const setup = await admin.raw<{ secret: string; otpauthUri: string }>('POST', '/auth/mfa/setup');
    expect(setup.status).toBe(201);
    secret = setup.data.secret;
    expect(setup.data.otpauthUri).toContain('otpauth://totp/');

    // Wrong code does not activate the factor.
    const wrong = await admin.raw('POST', '/auth/mfa/enable', { code: '000000' });
    expect(wrong.status).toBe(401);

    const enabled = await admin.raw<{ recoveryCodes: string[] }>('POST', '/auth/mfa/enable', { code: totpCode(secret) });
    expect(enabled.status).toBe(201);
    expect(enabled.data.recoveryCodes).toHaveLength(8);
    recovery = enabled.data.recoveryCodes;

    const after = await admin.raw<{ enabled: boolean; recoveryCodesLeft: number }>('GET', '/auth/mfa/status');
    expect(after.data.enabled).toBe(true);
    expect(after.data.recoveryCodesLeft).toBe(8);
  });

  it('stops login at the second factor and completes it with a valid code', async () => {
    const stopped = await ApiClient.rawLogin(testApp.baseUrl, email, password);
    expect(stopped.status).toBe(201);
    expect(stopped.data.mfaRequired).toBe(true);
    expect(stopped.data.token).toBe('');
    const challenge = stopped.data.challenge!;

    const wrong = await admin.raw('POST', '/auth/mfa/verify', { challenge, code: '000000' });
    expect(wrong.status).toBe(401);
    expect(ApiClient.errorOf(wrong).code).toBe('MFA_INVALID_CODE');

    const done = await admin.raw<{ token: string }>('POST', '/auth/mfa/verify', { challenge, code: totpCode(secret) });
    expect(done.status).toBe(201);
    expect(done.data.token.length).toBeGreaterThan(20);

    const me = new ApiClient(testApp.baseUrl);
    me.setToken(done.data.token);
    const meRes = await me.raw("GET", "/me");
    expect(meRes.status).toBe(200);
  });

  it('accepts a recovery code once, then refuses it', async () => {
    const stopped = await ApiClient.rawLogin(testApp.baseUrl, email, password);
    const challenge = stopped.data.challenge!;
    const code = recovery[0]!;

    const first = await admin.raw('POST', '/auth/mfa/verify', { challenge, code });
    expect(first.status).toBe(201);

    const stoppedAgain = await ApiClient.rawLogin(testApp.baseUrl, email, password);
    const second = await admin.raw('POST', '/auth/mfa/verify', { challenge: stoppedAgain.data.challenge!, code });
    expect(second.status).toBe(401);
  });

  it('requires the password to disable the factor', async () => {
    const wrong = await admin.raw('DELETE', '/auth/mfa', { password: 'not-my-password' });
    expect(wrong.status).toBe(401);

    const disabled = await admin.raw('DELETE', '/auth/mfa', { password });
    expect(disabled.status).toBe(200);

    const plain = await ApiClient.rawLogin(testApp.baseUrl, email, password);
    expect(plain.status).toBe(201);
    expect(plain.data.mfaRequired).toBeUndefined();
    expect(plain.data.token.length).toBeGreaterThan(20);
  });
});
