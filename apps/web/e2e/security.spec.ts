import { expect, test } from '@playwright/test';

/**
 * X.2 — the operator UI must not be framable and must not advertise the server
 * fingerprint. Headers are asserted on the login page (no session needed).
 */
test('operator UI sends baseline security headers', async ({ request }) => {
  const response = await request.get('/');
  expect(response.status()).toBe(200);
  const headers = response.headers();
  expect(headers['x-content-type-options']).toBe('nosniff');
  expect(headers['x-frame-options']).toBe('DENY');
  expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
  expect(headers['permissions-policy']).toContain('camera=()');
  expect(headers['x-powered-by']).toBeUndefined();
});
