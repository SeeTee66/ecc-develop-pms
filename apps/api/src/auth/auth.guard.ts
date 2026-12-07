import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { IS_PUBLIC_KEY } from './public.decorator';
import { verifyUserToken } from './jwt';

/** Shape of an authenticated request, attached by AuthGuard. */
export type AuthedRequest = Request & { tenantId?: string; userId?: string; role?: string };

/**
 * Global guard (runs first): every non-public route requires a valid user token.
 * The resolved tenantId drives the RLS session GUC; userId/role drive RolesGuard.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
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
    req.tenantId = payload.tenantId;
    req.userId = payload.userId;
    req.role = payload.role;
    return true;
  }
}
