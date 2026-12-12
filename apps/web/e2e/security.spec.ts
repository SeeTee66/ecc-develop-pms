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

/**
 * X.7 (NFR-04) — every HTML document is served under a Content-Security-Policy
 * with a per-request nonce, and every script Next.js emits carries that nonce.
 * Without the nonce stamping the page would hydrate nothing, so this test also
 * guards the wiring between the proxy and the App Router renderer.
 */
test('operator UI enforces a nonce-based Content-Security-Policy', async ({ request }) => {
  const first = await request.get('/');
  expect(first.status()).toBe(200);
  const policy = first.headers()['content-security-policy'];
  expect(policy).toBeTruthy();

  const directives = new Map(
    policy!.split(';').map((part) => {
      const [name, ...values] = part.trim().split(/\s+/);
      return [name, values];
    })
  );
  const scriptSrc = directives.get('script-src') ?? [];
  const nonceDirective = scriptSrc.find((value) => value.startsWith("'nonce-"));
  expect(nonceDirective).toBeTruthy();
  const nonce = nonceDirective!.slice("'nonce-".length, -1);
  expect(nonce.length).toBeGreaterThanOrEqual(16);
  expect(scriptSrc).toContain("'strict-dynamic'");
  expect(scriptSrc).not.toContain("'unsafe-inline'");
  expect(directives.get('default-src')).toEqual(["'self'"]);
  expect(directives.get('object-src')).toEqual(["'none'"]);
  expect(directives.get('base-uri')).toEqual(["'self'"]);
  expect(directives.get('form-action')).toEqual(["'self'"]);
  expect(directives.get('frame-ancestors')).toEqual(["'none'"]);

  const html = await first.text();
  const scriptTags = html.match(/<script\b[^>]*>/g) ?? [];
  expect(scriptTags.length).toBeGreaterThan(0);
  for (const tag of scriptTags) {
    expect(tag).toContain(`nonce="${nonce}"`);
  }
  // At least one inline script (the flight payload) must be nonced too, not just the src chunks.
  expect(scriptTags.some((tag) => !tag.includes('src='))).toBe(true);

  const second = await request.get('/');
  expect(second.headers()['content-security-policy']).not.toBe(policy);
});
