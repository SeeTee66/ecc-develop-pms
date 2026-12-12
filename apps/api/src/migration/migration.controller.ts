import { Body, Controller, Get, Param, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { applyMigrationRequest, approveMigrationRequest, createMigrationDryRunRequest } from '@resmart/contracts';
import type { MigrationRunDto } from '@resmart/contracts';
import { RequirePermission } from '../auth/roles.guard';
import { ValidationError } from '../common/errors';
import { MigrationService } from './migration.service';

type AuthedRequest = Request & { tenantId?: string; userId?: string };

/**
 * X.4 / E2E-15 — onboarding and migration console.
 * The analysis is a management action (it reads the whole export); approving a
 * cutover is an admin decision because it authorises the night of the switch.
 */
@Controller('migration')
export class MigrationController {
  constructor(private readonly migration: MigrationService) {}

  @Post('dry-runs')
  @RequirePermission('migration.manage')
  async dryRun(@Req() req: AuthedRequest, @Body() raw: unknown): Promise<MigrationRunDto> {
    const parsed = createMigrationDryRunRequest.safeParse(raw);
    if (!parsed.success) throw new ValidationError(parsed.error.issues.map((i) => i.path.join('.') + ': ' + i.message).join('; '));
    return this.migration.dryRun(req.tenantId!, req.userId!, parsed.data.sourceLabel, {
      ...parsed.data.envelope,
      ratePlans: parsed.data.envelope.ratePlans,
      openBalances: parsed.data.envelope.openBalances,
      payments: parsed.data.envelope.payments
    });
  }

  @Get('runs')
  @RequirePermission('migration.read')
  async list(@Req() req: AuthedRequest): Promise<MigrationRunDto[]> {
    return this.migration.list(req.tenantId!);
  }

  @Get('runs/:id')
  @RequirePermission('migration.read')
  async get(@Req() req: AuthedRequest, @Param('id') id: string): Promise<MigrationRunDto> {
    return this.migration.get(req.tenantId!, id);
  }

  @Post('runs/:id/approve')
  @RequirePermission('migration.manage')
  async approve(@Req() req: AuthedRequest, @Param('id') id: string, @Body() raw: unknown): Promise<MigrationRunDto> {
    const parsed = approveMigrationRequest.safeParse(raw);
    if (!parsed.success) throw new ValidationError(parsed.error.issues.map((i) => i.path.join('.') + ': ' + i.message).join('; '));
    return this.migration.approve(req.tenantId!, req.userId!, id, parsed.data.note);
  }

  /**
   * APPLY phase (X.4b). The approved envelope must be presented again: the write
   * is accepted only if its sha256 matches the payload the dry run reconciled.
   */
  @Post('runs/:id/apply')
  @RequirePermission('migration.manage')
  async apply(@Req() req: AuthedRequest, @Param('id') id: string, @Body() raw: unknown): Promise<MigrationRunDto> {
    const parsed = applyMigrationRequest.safeParse(raw);
    if (!parsed.success) throw new ValidationError(parsed.error.issues.map((i) => i.path.join('.') + ': ' + i.message).join('; '));
    return this.migration.apply(req.tenantId!, req.userId!, id, parsed.data.envelope, parsed.data.note);
  }
}
