import { Body, Controller, HttpCode, HttpException, Inject, Post, Req, Res, UnauthorizedException } from '@nestjs/common';
import type { Request, Response } from 'express';
import * as bcrypt from 'bcryptjs';
import { eq, sql } from 'drizzle-orm';
import * as schema from '../db/schema';
import { TENANT_DB } from '../db/tenant-db';
import type { TenantDb } from '../db/tenant-db';
import { PG_POOL } from '../db/db.module';
import type { Pool } from 'pg';
import { loginRequest, userRoleSchema } from '@resmart/contracts';
import type { LoginResponse } from '@resmart/contracts';
import { Public } from './public.decorator';
import { signMfaChallenge, signUserToken, verifyMfaChallenge, SESSION_TTL_MS } from './jwt';
import { DomainError, ValidationError } from '../common/errors';
import { LoginRateLimiter } from './login-rate-limit';
import { AuditService } from '../audit/audit.service';
import { MfaService } from './mfa.service';

type AuthedRequest = Request & { tenantId?: string; userId?: string; sessionId?: string };

/**
 * POST /auth/login — the only public route besides tenant bootstrap.
 *
 * The user lookup runs on the ADMIN pool (superuser): before authentication we
 * do not know which tenant a user belongs to, so the RLS GUC cannot be set.
 * This mirrors the bootstrap pattern; the returned token then drives RLS for
 * every subsequent request. Passwords are bcrypt-hashed; the hash is never
 * returned by any endpoint. Failed attempts are rate-limited per (IP, account)
 * and per IP (X.2): a 429 carries Retry-After and the counters reset on success.
 *
 * A successful login opens a session row (FR-25-02): the token carries its id,
 * the guard checks it on every call, and logout/deactivation revoke it.
 * A disabled account cannot sign in (`ACCOUNT_DISABLED`).
 */
@Controller('auth')
export class AuthController {
  constructor(
    @Inject(TENANT_DB) private readonly tenantDb: TenantDb,
    @Inject(PG_POOL) private readonly adminPool: Pool,
    private readonly loginLimiter: LoginRateLimiter,
    private readonly audit: AuditService,
    private readonly mfa: MfaService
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
    // Correct credentials on a disabled account: state is explicit (FR-25-02).
    if (row.status !== 'active') {
      throw new HttpException({ code: 'ACCOUNT_DISABLED', message: 'account is disabled' }, 403);
    }

    this.loginLimiter.resetAccount(ip, email);

    // Second factor (FR-25-02, NFR-02): the password alone issues no session.
    if (await this.mfa.isEnabled(row.tenantId, row.id)) {
      return { token: '', tenantId: row.tenantId, userId: row.id, role: userRoleSchema.parse(row.role), mfaRequired: true, challenge: signMfaChallenge({ tenantId: row.tenantId, userId: row.id }) };
    }

    return this.openSession(row);
  }

  /**
   * POST /auth/mfa/verify — completes a login that stopped on the second factor.
   * The challenge is short-lived and grants nothing on its own; a wrong code is a
   * 401 and the attempt is rate-limited like a password guess.
   */
  @Post('mfa/verify')
  @Public()
  async verifyMfa(@Body() raw: unknown, @Req() req: Request): Promise<LoginResponse> {
    const body = (raw ?? {}) as { challenge?: unknown; code?: unknown };
    if (typeof body.challenge !== 'string' || typeof body.code !== 'string') {
      throw new ValidationError('challenge and code are required');
    }
    const parsed = verifyMfaChallenge(body.challenge);
    if (!parsed) throw new DomainError('MFA_CHALLENGE_INVALID', 'challenge is invalid or expired');

    const ip = req.ip ?? req.socket.remoteAddress ?? 'unknown';
    const rows = await this.tenantDb.withAdmin(async (db) => db.select().from(schema.users).where(eq(schema.users.id, parsed.userId)).limit(1));
    const row = rows[0];
    if (!row || row.status !== 'active') throw new HttpException({ code: 'ACCOUNT_DISABLED', message: 'account is disabled' }, 403);

    const ok = await this.mfa.verify(row.tenantId, row.id, body.code);
    if (!ok) {
      this.loginLimiter.recordFailure(ip, row.email);
      throw new UnauthorizedException({ code: 'MFA_INVALID_CODE', message: 'invalid authenticator code' });
    }
    this.loginLimiter.resetAccount(ip, row.email);
    return this.openSession(row);
  }

  private async openSession(row: typeof schema.users.$inferSelect): Promise<LoginResponse> {
    const role = userRoleSchema.parse(row.role); // fail closed on unknown roles
    const sessionId = await this.tenantDb.withTenantTx(row.tenantId, async (db) => {
      // Housekeeping: expired sessions of this user can go; revoked ones stay as evidence.
      await db.delete(schema.userSessions).where(sql`${schema.userSessions.userId} = ${row.id} and ${schema.userSessions.expiresAt} <= now()`);
      const [session] = await db
        .insert(schema.userSessions)
        .values({
          tenantId: row.tenantId,
          userId: row.id,
          expiresAt: new Date(Date.now() + SESSION_TTL_MS)
        })
        .returning({ id: schema.userSessions.id });
      return session!.id;
    });

    return {
      token: signUserToken({ tenantId: row.tenantId, userId: row.id, role, sid: sessionId }),
      tenantId: row.tenantId,
      userId: row.id,
      role
    };
  }

  /**
   * POST /auth/logout — revokes the caller's session (FR-25-02, NFR-02).
   * The token is stateless, so the row is the authority: the guard refuses a
   * revoked session. Idempotent; audit keeps who closed which session.
   */
  @Post('logout')
  @HttpCode(200)
  async logout(@Req() req: AuthedRequest): Promise<{ status: 'revoked' }> {
    const tenantId = req.tenantId!;
    const userId = req.userId!;
    const sessionId = req.sessionId!;
    await this.tenantDb.withTenantTx(tenantId, async (db) => {
      await db
        .update(schema.userSessions)
        .set({ revokedAt: sql`now()` })
        .where(sql`${schema.userSessions.id} = ${sessionId} and ${schema.userSessions.revokedAt} is null`);
      await this.audit.log(db, tenantId, {
        entityType: 'user',
        entityId: userId,
        action: 'user.session_revoked',
        reason: 'logout',
        actorId: userId
      });
    });
    return { status: 'revoked' };
  }
}
