/**
 * X.2 — security review remediations.
 *
 * Covers the concrete fixes delivered with the review: baseline security headers
 * on API responses, login brute-force rate limiting (per account and per IP),
 * and the webhook SSRF guard (private/loopback targets rejected by default).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { bootApp, shutdownApp, type TestApp } from './app';
import { ApiClient } from './index';
import { LoginRateLimiter } from '../../src/auth/login-rate-limit';
import { isBlockedAddress } from '../../src/integrations/webhook-target';

describe('security (X.2)', () => {
  let testApp: TestApp;
  let admin: ApiClient;
  let adminEmail = '';

  beforeAll(async () => {
    testApp = await bootApp();
    admin = new ApiClient(testApp.baseUrl);
    adminEmail = 'security@e2e.test';
    const tenant = await admin.createTenant({
      name: 'Hotel Sicurezza',
      timezone: 'Europe/Rome',
      adminEmail,
      adminPassword: 'supersecret1',
      adminName: 'Security Admin'
    });
    admin.setToken(tenant.data.token);
  }, 240_000);

  afterAll(async () => {
    await shutdownApp(testApp);
  }, 120_000);

  it('sets baseline security headers and hides the server fingerprint', async () => {
    const res = await fetch(`${testApp.baseUrl}/me`);
    expect(res.status).toBe(401);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
    expect(res.headers.get('permissions-policy')).toContain('camera=()');
    expect(res.headers.get('x-powered-by')).toBeNull();
  });

  it('blocks login brute force with 429 and Retry-After, then recovers', async () => {
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const failed = await admin.raw('POST', '/auth/login', { email: adminEmail, password: 'wrong-password' });
      expect(failed.status).toBe(409);
      expect((failed.data as { code: string }).code).toBe('INVALID_CREDENTIALS');
    }

    const blocked = await fetch(`${testApp.baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: adminEmail, password: 'supersecret1' })
    });
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0);
    const body = (await blocked.json()) as { code: string };
    expect(body.code).toBe('RATE_LIMITED');

    // A counter reset (time window expiry, or an operator action) restores login.
    testApp.app.get(LoginRateLimiter).clear();
    const ok = await admin.raw('POST', '/auth/login', { email: adminEmail, password: 'supersecret1' });
    expect(ok.status).toBe(201);
  });

  it('rejects webhook endpoints that point at private or loopback targets (SSRF)', async () => {
    const previous = process.env.WEBHOOK_ALLOW_PRIVATE_TARGETS;
    delete process.env.WEBHOOK_ALLOW_PRIVATE_TARGETS;
    try {
      for (const url of ['http://127.0.0.1:9999/hook', 'http://localhost/hook', 'http://[::1]/hook', 'http://169.254.169.254/latest/meta-data']) {
        const created = await admin.createWebhookEndpoint({ url, events: ['reservation.confirmed'] });
        expect(created.status, url).toBe(422);
        expect((created.data as { code: string }).code, url).toBe('WEBHOOK_TARGET_BLOCKED');
      }
      const fileScheme = await admin.createWebhookEndpoint({ url: 'file:///etc/passwd', events: ['reservation.confirmed'] });
      expect(fileScheme.status).toBe(422);
    } finally {
      if (previous === undefined) delete process.env.WEBHOOK_ALLOW_PRIVATE_TARGETS;
      else process.env.WEBHOOK_ALLOW_PRIVATE_TARGETS = previous;
    }
  });

  it('classifies private, loopback, link-local and metadata addresses', () => {
    for (const address of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1']) {
      expect(isBlockedAddress(address), address).toBe(true);
    }
    for (const address of ['93.184.216.34', '8.8.8.8', '2606:4700:4700::1111']) {
      expect(isBlockedAddress(address), address).toBe(false);
    }
  });
});
