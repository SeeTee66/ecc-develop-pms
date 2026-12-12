import { NextResponse, type NextRequest } from 'next/server';

import { NONCE_HEADER, contentSecurityPolicy, createNonce } from './lib/csp';

/**
 * X.7 (NFR-04) — Content-Security-Policy for every HTML surface of the UI.
 *
 * The nonce is generated per request and written both to the response header
 * (so the browser enforces it) and to the forwarded request headers, where the
 * App Router picks it up and stamps it on the scripts it emits. Next.js reads
 * the CSP from the `content-security-policy` request header and the nonce from
 * `x-nonce`/our own header, so hydration keeps working under the policy.
 */
export function proxy(request: NextRequest): NextResponse {
  const nonce = createNonce();
  const csp = contentSecurityPolicy(nonce, { dev: process.env.NODE_ENV !== 'production' });

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('content-security-policy', csp);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set(NONCE_HEADER, nonce);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set('content-security-policy', csp);
  return response;
}

export const config = {
  /**
   * HTML and route handlers only: static chunks, images and the favicon are
   * served without a per-request nonce (and cannot execute inline script).
   * Client-side prefetches are RSC payloads, not documents, so they are skipped.
   */
  matcher: [
    {
      source: '/((?!_next/static|_next/image|favicon.ico).*)',
      missing: [
        { type: 'header', key: 'next-router-prefetch' },
        { type: 'header', key: 'purpose', value: 'prefetch' }
      ]
    }
  ]
};
