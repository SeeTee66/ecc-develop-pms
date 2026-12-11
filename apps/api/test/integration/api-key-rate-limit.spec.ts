/**
 * Public API quota (T4.2 operational limits, FR-25-04/NFR-02).
 *
 * A key carries a fixed-window cap (default 600/min) so an integration that
 * loops cannot exhaust the hotel database. The cap is read from
 * API_KEY_RATE_LIMIT_PER_MINUTE at check time, which lets this spec run with a
 * tiny limit without weakening production behaviour. Rejected calls (401/403)
 * must not spend quota the caller still needs after fixing its key or scope.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { bootApp, shutdownApp, type TestApp } from './app';
import { ApiClient } from './index';
import { ApiKeyRateLimiter } from '../../src/integrations/api-key-rate-limit';

describe('public API quota (T4.2)', () => {
  let testApp: TestApp;
  let admin: ApiClient;
  let readKey: string;
  let reservationsKey: string;

  beforeAll(async () => {
    testApp = await bootApp();
    admin = new ApiClient(testApp.baseUrl);
    const tenant = await admin.createTenant({
      name: 'Hotel Quota',
      timezone: 'Europe/Rome',
      adminEmail: 'quota@e2e.test',
      adminPassword: 'supersecret1',
      adminName: 'Quota Admin'
    });
    admin.setToken(tenant.data.token);
    await admin.createRoom({ name: 'Camera Quota', baseRate: { amount: 5000, currency: 'EUR' } });
    readKey = (await admin.createApiKey({ name: 'Chiave lettura', scopes: ['rooms:read'] })).data.key;
    reservationsKey = (
      await admin.createApiKey({ name: 'Chiave prenotazioni', scopes: ['reservations:read'] })
    ).data.key;
  }, 240_000);

  afterEach(() => {
    testApp.app.get(ApiKeyRateLimiter).clear();
    delete process.env.API_KEY_RATE_LIMIT_PER_MINUTE;
  });

  afterAll(async () => {
    delete process.env.API_KEY_RATE_LIMIT_PER_MINUTE;
    await shutdownApp(testApp);
  }, 120_000);

  function call(key: string): Promise<Response> {
    return fetch(`${testApp.baseUrl}/v1/rooms`, { headers: { 'x-api-key': key } });
  }

  it('enforces a fixed-window quota and recovers once the cap allows it again', async () => {
    process.env.API_KEY_RATE_LIMIT_PER_MINUTE = '3';

    const first = await call(readKey);
    expect(first.status).toBe(200);
    expect(first.headers.get('x-ratelimit-limit')).toBe('3');
    expect(first.headers.get('x-ratelimit-remaining')).toBe('2');
    expect(Number(first.headers.get('x-ratelimit-reset'))).toBeGreaterThan(Math.floor(Date.now() / 1000));

    expect((await call(readKey)).headers.get('x-ratelimit-remaining')).toBe('1');
    expect((await call(readKey)).headers.get('x-ratelimit-remaining')).toBe('0');

    const blocked = await call(readKey);
    expect(blocked.status).toBe(429);
    const body = (await blocked.json()) as { code: string; message: string };
    expect(body.code).toBe('API_RATE_LIMITED');
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0);

    // Raising the cap (operator config, applied at the next check) lets the same
    // key through again without waiting for the window to roll over.
    delete process.env.API_KEY_RATE_LIMIT_PER_MINUTE;
    const allowed = await call(readKey);
    expect(allowed.status).toBe(200);
  });

  it('does not spend quota on missing keys or missing scopes', async () => {
    process.env.API_KEY_RATE_LIMIT_PER_MINUTE = '1';

    const anonymous = await fetch(`${testApp.baseUrl}/v1/rooms`);
    expect(anonymous.status).toBe(401);

    const denied = await call(reservationsKey);
    expect(denied.status).toBe(403);
    expect(((await denied.json()) as { code: string }).code).toBe('API_SCOPE_DENIED');

    // The single unit of quota is still available for a valid call.
    const allowed = await call(readKey);
    expect(allowed.status).toBe(200);
    expect(allowed.headers.get('x-ratelimit-remaining')).toBe('0');
  });
});
