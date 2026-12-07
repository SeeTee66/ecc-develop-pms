import { CanActivate, ExecutionContext, ForbiddenException, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { UserRole } from '@resmart/contracts';
import { IS_PUBLIC_KEY } from './public.decorator';
import type { AuthedRequest } from './auth.guard';
import { PERMISSIONS, PERMISSION_KEY } from './permissions';

/** Mark a route with the permission key required to call it (see PERMISSIONS). */
export const RequirePermission = (permission: string) => {
  return SetMetadata(PERMISSION_KEY, permission);
};

/**
 * Global guard (runs after AuthGuard): enforces the permission model per operation.
 * Spec §2.2 — every action is checked on the server; a role that lacks the
 * permission gets 403, regardless of what any client believes.
 */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [context.getHandler(), context.getClass()]);
    if (isPublic) return true;

    const permission = this.reflector.getAllAndOverride<string | undefined>(PERMISSION_KEY, [context.getHandler(), context.getClass()]);
    if (!permission) return true; // routes without an explicit permission only need authentication

    const req = context.switchToHttp().getRequest<AuthedRequest>();
    const allowed = PERMISSIONS[permission];
    if (!allowed) {
      // Unknown permission key is a server-side configuration bug — fail closed.
      throw new ForbiddenException({ code: 'FORBIDDEN', message: `unknown permission '${permission}'` });
    }
    if (!req.role || !allowed.includes(req.role as UserRole)) {
      throw new ForbiddenException({ code: 'FORBIDDEN', message: `role '${req.role ?? '?'}' cannot perform '${permission}'` });
    }
    return true;
  }
}
