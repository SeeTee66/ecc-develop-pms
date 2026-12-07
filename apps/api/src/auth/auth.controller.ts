import { Body, Controller, Inject, Post } from '@nestjs/common';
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

/**
 * POST /auth/login — the only public route besides tenant bootstrap.
 *
 * The user lookup runs on the ADMIN pool (superuser): before authentication we
 * do not know which tenant a user belongs to, so the RLS GUC cannot be set.
 * This mirrors the bootstrap pattern; the returned token then drives RLS for
 * every subsequent request. Passwords are bcrypt-hashed; the hash is never
 * returned by any endpoint.
 */
@Controller('auth')
export class AuthController {
  constructor(
    @Inject(TENANT_DB) private readonly tenantDb: TenantDb,
    @Inject(PG_POOL) private readonly adminPool: Pool
  ) {}

  @Post('login')
  @Public()
  async login(@Body() raw: unknown): Promise<LoginResponse> {
    const body = loginRequest.safeParse(raw);
    if (!body.success) throw new ValidationError('invalid login request');

    const email = body.data.email.trim().toLowerCase();
    const { password } = body.data;
    // Admin pool: no tenant GUC exists yet (see class doc).
    const rows = await this.tenantDb.withAdmin(async (db) => {
      return db.select().from(schema.users).where(eq(schema.users.email, email)).limit(1);
    });

    // Constant-shape failure: unknown email and wrong password are indistinguishable.
    const row = rows[0];
    if (!row || !(await bcrypt.compare(password, row.passwordHash))) {
      throw new DomainError('INVALID_CREDENTIALS', 'invalid email or password');
    }

    const role = userRoleSchema.parse(row.role); // fail closed on unknown roles
    return {
      token: signUserToken({ tenantId: row.tenantId, userId: row.id, role }),
      tenantId: row.tenantId,
      userId: row.id,
      role
    };
  }
}
