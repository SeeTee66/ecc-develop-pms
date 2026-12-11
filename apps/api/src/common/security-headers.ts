import type { INestApplication } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';

/**
 * Baseline security headers (X.2, NFR-04).
 *
 * The API answers JSON only: framing, MIME sniffing and referrer leakage have no
 * legitimate use here. HSTS is left to the TLS terminator because the API may be
 * reached over plain HTTP inside the private network; it must be enabled on the
 * public edge. A full CSP belongs to the web app, not to JSON responses.
 */
export function applySecurityHeaders(app: INestApplication): void {
  const express = app.getHttpAdapter().getInstance() as { disable?: (setting: string) => void };
  express.disable?.('x-powered-by');
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });
}
