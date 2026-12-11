import { Body, Controller, HttpException, Inject, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import * as bcrypt from 'bcryptjs';
import { eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import { TENANT_DB } from '../db/tenant-db';
import type { TenantDb } from '../db/tenant-db';
import { PG_POOL } from '../db/db.module';
import type { Pool } from 'pg';
import { loginRequest, userRoleSchema } from '@resmart/contracts';
import type { LoginResponse } from '@resmart/contracts';
import { Public } from './public.decorator';
import { signUserToken } from './jwt';
import { DomainError, ValidationError } from '../common/errors';
import { LoginRateLimiter } from './login-rate-limit';

/**
 * POST /auth/login — the only public route besides tenant bootstrap.
 *
 * The user lookup runs on the ADMIN pool (superuser): before authentication we
 * do not know which tenant a user belongs to, so the RLS GUC cannot be set.
 * This mirrors the bootstrap pattern; the returned token then drives RLS for
 * every subsequent request. Passwords are bcrypt-hashed; the hash is never
 * returned by any endpoint. Failed attempts are rate-limited per (IP, account)
 * and per IP (X.2): a 429 carries Retry-After and the counters reset on success.
 */
@Controller('auth')
export class AuthController {
  constructor(
    @Inject(TENANT_DB) private readonly tenantDb: TenantDb,
    @Inject(PG_POOL) private readonly adminPool: Pool,
    private readonly loginLimiter: LoginRateLimiter
  ) {}

  @Post('login')
  @Public()
  async login(
    @Body() raw: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response
  ): Promise<LoginResponse> {
    const body = loginRequest.safeParse(raw);
    if (!body.success) throw new ValidationError('invalid login request');

    const email = body.data.email.trim().toLowerCase();
    const { password } = body.data;
    const ip = req.ip ?? req.socket.remoteAddress ?? 'unknown';

    const wait = this.loginLimiter.blockedFor(ip, email);
    if (wait > 0) {
      res.setHeader('Retry-After', String(wait));
      throw new HttpException({ code: 'RATE_LIMITED', message: 'too many login attempts, retry later' }, 429);
    }

    // Admin pool: no tenant GUC exists yet (see class doc).
    const rows = await this.tenantDb.withAdmin(async (db) => {
      return db.select().from(schema.users).where(eq(schema.users.email, email)).limit(1);
    });

    // Constant-shape failure: unknown email and wrong password are indistinguishable.
    const row = rows[0];
    if (!row || !(await bcrypt.compare(password, row.passwordHash))) {
      this.loginLimiter.recordFailure(ip, email);
      throw new DomainError('INVALID_CREDENTIALS', 'invalid email or password');
    }

    this.loginLimiter.resetAccount(ip, email);
    const role = userRoleSchema.parse(row.role); // fail closed on unknown roles
    return {
      token: signUserToken({ tenantId: row.tenantId, userId: row.id, role }),
      tenantId: row.tenantId,
      userId: row.id,
      role
    };
  }
}
