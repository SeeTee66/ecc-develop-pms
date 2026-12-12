import { CanActivate, ExecutionContext, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import type { Pool } from 'pg';
import { IS_PUBLIC_KEY } from './public.decorator';
import { verifyUserToken } from './jwt';
import { PG_POOL } from '../db/db.module';

/** Shape of an authenticated request, attached by AuthGuard. */
export type AuthedRequest = Request & { tenantId?: string; userId?: string; role?: string; sessionId?: string };

/**
 * Global guard (runs first): every non-public route requires a valid user token.
 * The resolved tenantId drives the RLS session GUC; userId/role drive RolesGuard.
 *
 * FR-25-02 / NFR-02: the signature is not enough. The guard also reads the login
 * session and the account on the admin pool (no tenant GUC exists yet):
 *  - unknown, revoked or expired session → `SESSION_REVOKED`;
 *  - disabled account → `USER_DISABLED`.
 * One indexed read per authenticated call, no in-memory state: revocation is
 * immediate on every API instance.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(PG_POOL) private readonly adminPool: Pool
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [context.getHandler(), context.getClass()]);
    if (isPublic) return true;

    const req = context.switchToHttp().getRequest<AuthedRequest>();
    const header = req.headers.authorization ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    if (!token) {
      throw new UnauthorizedException({ code: 'UNAUTHORIZED', message: 'missing bearer token' });
    }
    const payload = verifyUserToken(token);
    if (!payload) {
      throw new UnauthorizedException({ code: 'UNAUTHORIZED', message: 'invalid or expired token' });
    }

    const { rows } = await this.adminPool.query<{ status: string; revoked_at: Date | null; expired: boolean }>(
      `select u.status,
              s.revoked_at,
              s.expires_at <= now() as expired
         from users u
         join user_sessions s on s.user_id = u.id and s.id = $2
        where u.id = $1`,
      [payload.userId, payload.sid]
    );
    const account = rows[0];
    if (!account) {
      throw new UnauthorizedException({ code: 'SESSION_REVOKED', message: 'session not found or expired, sign in again' });
    }
    if (account.status !== 'active') {
      throw new UnauthorizedException({ code: 'USER_DISABLED', message: 'account is disabled' });
    }
    if (account.revoked_at || account.expired) {
      throw new UnauthorizedException({ code: 'SESSION_REVOKED', message: 'session has been revoked, sign in again' });
    }

    req.tenantId = payload.tenantId;
    req.userId = payload.userId;
    req.role = payload.role;
    req.sessionId = payload.sid;
    return true;
  }
}
