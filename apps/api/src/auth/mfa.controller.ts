import { Body, Controller, Delete, Get, Inject, Param, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import { TENANT_DB, TenantDb } from '../db/tenant-db';
import { AuditService } from '../audit/audit.service';
import { RequirePermission } from './roles.guard';
import { ValidationError } from '../common/errors';
import { MfaService } from './mfa.service';

type AuthedRequest = Request & { tenantId?: string; userId?: string };

/**
 * MFA self-service (FR-25-02, NFR-02): any staff member can enrol their own
 * authenticator; disabling requires the password, so a stolen session alone
 * cannot remove the factor. Administrator-forced enrolment for privileged roles
 * is reported as a nudge in the UI, not silently enforced here.
 */
@Controller('auth/mfa')
export class MfaController {
  constructor(
    @Inject(TENANT_DB) private readonly tenantDb: TenantDb,
    private readonly mfa: MfaService,
    private readonly audit: AuditService
  ) {}

  @Get('status')
  async status(@Req() req: AuthedRequest) {
    return this.mfa.status(req.tenantId!, req.userId!);
  }

  /** Starts (or restarts) enrolment; returns the secret once, plus the otpauth URI. */
  @Post('setup')
  async setup(@Req() req: AuthedRequest): Promise<{ secret: string; otpauthUri: string }> {
    const rows = await this.tenantDb.withAdmin(async (db) => db.select().from(schema.users).where(eq(schema.users.id, req.userId!)).limit(1));
    const email = rows[0]?.email ?? 'staff';
    const setup = await this.mfa.setup(req.tenantId!, req.userId!, email);
    await this.tenantDb.withTenantTx(req.tenantId!, async (db) => {
      await this.audit.log(db, req.tenantId!, {
        entityType: 'user',
        entityId: req.userId!,
        action: 'user.mfa_setup_started',
        reason: 'authenticator enrolment',
        actorId: req.userId
      });
    });
    return setup;
  }

  /** Proves the authenticator works, activates the factor and returns recovery codes ONCE. */
  @Post('enable')
  async enable(@Req() req: AuthedRequest, @Body() raw: unknown): Promise<{ recoveryCodes: string[] }> {
    const code = String((raw as { code?: unknown })?.code ?? '');
    if (!/^\d{6}$/.test(code)) throw new ValidationError('code must be 6 digits');
    const result = await this.mfa.enable(req.tenantId!, req.userId!, code);
    await this.tenantDb.withTenantTx(req.tenantId!, async (db) => {
      await this.audit.log(db, req.tenantId!, {
        entityType: 'user',
        entityId: req.userId!,
        action: 'user.mfa_enabled',
        reason: 'totp',
        actorId: req.userId
      });
    });
    return result;
  }

  @Delete()
  async disable(@Req() req: AuthedRequest, @Body() raw: unknown): Promise<{ disabled: true }> {
    const password = String((raw as { password?: unknown })?.password ?? '');
    if (!password) throw new ValidationError('password is required');
    const result = await this.mfa.disable(req.tenantId!, req.userId!, password);
    await this.tenantDb.withTenantTx(req.tenantId!, async (db) => {
      await this.audit.log(db, req.tenantId!, {
        entityType: 'user',
        entityId: req.userId!,
        action: 'user.mfa_disabled',
        reason: 'password confirmed',
        actorId: req.userId
      });
    });
    return result;
  }

  /**
   * Admin-forced reset: an administrator can clear another account's factor when the
   * device is lost and no recovery code is available. Audited, password never needed
   * by the admin (they cannot read the secret either).
   */
  @Post('reset/:userId')
  @RequirePermission('users.manage')
  async reset(@Req() req: AuthedRequest, @Param('userId') userId: string): Promise<{ reset: true }> {
    const rows = await this.tenantDb.withAdmin(async (db) => db.select().from(schema.users).where(eq(schema.users.id, userId)).limit(1));
    const target = rows[0];
    if (!target) throw new ValidationError('unknown user');
    await this.tenantDb.withTenantTx(req.tenantId!, async (db) => {
      await db.delete(schema.userMfa).where(eq(schema.userMfa.userId, userId));
      await db.delete(schema.userRecoveryCodes).where(eq(schema.userRecoveryCodes.userId, userId));
      await this.audit.log(db, req.tenantId!, {
        entityType: 'user',
        entityId: userId,
        action: 'user.mfa_reset',
        reason: 'administrator reset',
        actorId: req.userId
      });
    });
    return { reset: true };
  }
}
