import type { NextConfig } from 'next';

/**
 * Security headers for the operator UI (X.2, NFR-04). The session cookie is
 * httpOnly and the app is same-origin only, so framing and MIME sniffing have no
 * legitimate use. HSTS belongs to the TLS terminator (Vercel/VPS proxy).
 */
const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' }
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // The contracts package is type-only for the UI, but transpiling it keeps
  // any future runtime schema import working without a build step.
  transpilePackages: ['@resmart/contracts'],
  async headers() {
    return [{ source: '/(.*)', headers: securityHeaders }];
  }
};

export default nextConfig;
