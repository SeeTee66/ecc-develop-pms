import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  HttpException,
  Inject,
  Injectable,
  SetMetadata,
  UnauthorizedException
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import { and, eq, isNull } from 'drizzle-orm';
import * as schema from '../db/schema';
import { TENANT_DB, TenantDb } from '../db/tenant-db';
import { ApiKeyRateLimiter } from './api-key-rate-limit';
import { hashApiKey, parseApiKey } from './secrets';

export const API_SCOPE_KEY = 'resmart:api_scope';

/** Declare the scope a public API route needs (FR-25-04). */
export const RequireApiScope = (scope: string) => SetMetadata(API_SCOPE_KEY, scope);

export type ApiKeyRequest = Request & { tenantId?: string; apiKeyId?: string; apiScopes?: string[] };

function extractKey(req: Request): string | null {
  const authorization = req.headers.authorization ?? '';
  if (authorization.startsWith('ApiKey ')) return authorization.slice('ApiKey '.length).trim();
  const header = req.headers['x-api-key'];
  if (typeof header === 'string' && header.trim()) return header.trim();
  return null;
}

/**
 * Public API authentication (FR-25-04): a key identifies a tenant and carries
 * explicit scopes. The key embeds the tenant id so the lookup itself runs under
 * that tenant's RLS context — a key can never resolve rows of another tenant.
 * Revocation is immediate: every request re-reads the key row. A fixed-window
 * quota per key (T4.2 operational limits) returns 429 `API_RATE_LIMITED` with
 * `Retry-After` and the usual `x-ratelimit-*` headers.
 */
@Injectable()
export class ApiKeyGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(TENANT_DB) private readonly tenantDb: TenantDb,
    private readonly rateLimiter: ApiKeyRateLimiter
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<ApiKeyRequest>();
    const raw = extractKey(req);
    if (!raw) throw new UnauthorizedException({ code: 'API_KEY_MISSING', message: 'missing API key' });

    const parsed = parseApiKey(raw);
    if (!parsed) throw new UnauthorizedException({ code: 'API_KEY_INVALID', message: 'malformed API key' });

    const [row] = await this.tenantDb.withTenant(parsed.tenantId, (db) =>
      db
        .select()
        .from(schema.apiKeys)
        .where(and(eq(schema.apiKeys.keyHash, hashApiKey(raw)), isNull(schema.apiKeys.revokedAt)))
        .limit(1)
    );
    if (!row) throw new UnauthorizedException({ code: 'API_KEY_INVALID', message: 'unknown or revoked API key' });

    // Best-effort usage timestamp; a failure here must not fail the request.
    await this.tenantDb
      .withTenant(parsed.tenantId, (db) =>
        db.update(schema.apiKeys).set({ lastUsedAt: new Date() }).where(eq(schema.apiKeys.id, row.id))
      )
      .catch(() => undefined);

    req.tenantId = row.tenantId;
    req.apiKeyId = row.id;
    req.apiScopes = row.scopes;

    const required = this.reflector.getAllAndOverride<string | undefined>(API_SCOPE_KEY, [
      context.getHandler(),
      context.getClass()
    ]);
    if (required && !row.scopes.includes(required)) {
      throw new ForbiddenException({ code: 'API_SCOPE_DENIED', message: `API key lacks scope '${required}'` });
    }

    // Quota is consumed only by authorized calls: a 401/403 must not burn budget
    // the caller could use after fixing its key or scope.
    const decision = this.rateLimiter.consume(row.id);
    const res = context.switchToHttp().getResponse<Response>();
    res.setHeader('x-ratelimit-limit', String(decision.limit));
    res.setHeader('x-ratelimit-remaining', String(decision.remaining));
    res.setHeader('x-ratelimit-reset', String(Math.ceil(decision.resetAt / 1000)));
    if (!decision.allowed) {
      res.setHeader('Retry-After', String(decision.retryAfterSeconds));
      throw new HttpException(
        { code: 'API_RATE_LIMITED', message: 'API key quota exceeded, retry later' },
        429
      );
    }
    return true;
  }
}
