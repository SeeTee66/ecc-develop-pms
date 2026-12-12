/**
 * Content-Security-Policy for the operator UI (X.7, NFR-04).
 *
 * The UI is same-origin only: every API call happens server-side through
 * `lib/api.ts`, so the browser never needs to reach another origin. Scripts are
 * locked to a per-request nonce with `strict-dynamic`, which lets the Next.js
 * bootstrap load its own chunks while blocking any injected inline script.
 *
 * `style-src` keeps `'unsafe-inline'`: React/Next emit inline `style` attributes
 * and the App Router injects inline <style> blocks for critical CSS; a nonce
 * cannot cover attributes, and stylesheet injection is not an XSS vector here
 * because `script-src` is nonce-locked.
 */
export function createNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function contentSecurityPolicy(nonce: string, options: { dev?: boolean } = {}): string {
  const scriptSources = ["'self'", `'nonce-${nonce}'`, "'strict-dynamic'"];
  // `next dev` compiles with eval and holds a websocket to the dev server.
  if (options.dev) scriptSources.push("'unsafe-eval'");
  const connectSources = options.dev ? ["'self'", 'ws:', 'wss:'] : ["'self'"];

  return [
    "default-src 'self'",
    `script-src ${scriptSources.join(' ')}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    `connect-src ${connectSources.join(' ')}`,
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'"
  ].join('; ');
}

/** Header carrying the nonce to the App Router renderer. */
export const NONCE_HEADER = 'x-resmart-nonce';
