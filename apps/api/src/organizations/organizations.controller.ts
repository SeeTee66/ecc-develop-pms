import { Body, Controller, Delete, Get, Param, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { createOrganizationRequest, grantPropertyRequest } from '@resmart/contracts';
import type { ConsentCodeDto, OrganizationDto, OrganizationPropertyKpiDto, PropertyGrantDto } from '@resmart/contracts';
import { RequirePermission } from '../auth/roles.guard';
import { ValidationError } from '../common/errors';
import { OrganizationsService } from './organizations.service';

type AuthedRequest = Request & { tenantId?: string; userId?: string };

/**
 * T4.3 (DEC-19/20/21/22): aggregation over properties. Reads require membership;
 * writes require `org_admin` and a consent code issued by the property itself.
 */
@Controller('organizations')
export class OrganizationsController {
  constructor(private readonly organizations: OrganizationsService) {}

  @Get()
  @RequirePermission('organization.read')
  async list(@Req() req: AuthedRequest): Promise<OrganizationDto[]> {
    return this.organizations.listForUser(req.userId!);
  }

  @Post()
  @RequirePermission('organization.manage')
  async create(@Req() req: AuthedRequest, @Body() raw: unknown): Promise<OrganizationDto> {
    const parsed = createOrganizationRequest.safeParse(raw);
    if (!parsed.success) throw new ValidationError(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
    return this.organizations.create(req.tenantId!, req.userId!, parsed.data.name);
  }

  /** Property admin (this tenant) issues a one-time consent code. */
  @Post('consent-code')
  @RequirePermission('organization.manage')
  async consentCode(@Req() req: AuthedRequest): Promise<ConsentCodeDto> {
    return this.organizations.issueConsentCode(req.tenantId!, req.userId!);
  }

  @Post(':id/grants')
  @RequirePermission('organization.manage')
  async grant(@Req() req: AuthedRequest, @Param('id') id: string, @Body() raw: unknown): Promise<PropertyGrantDto> {
    const parsed = grantPropertyRequest.safeParse(raw);
    if (!parsed.success) throw new ValidationError(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
    return this.organizations.grant(req.userId!, id, OrganizationsService.assertSlug(parsed.data.slug), parsed.data.consentCode);
  }

  @Delete(':id/grants/:tenantId')
  @RequirePermission('organization.manage')
  async revoke(@Req() req: AuthedRequest, @Param('id') id: string, @Param('tenantId') tenantId: string): Promise<{ revoked: true }> {
    await this.organizations.revoke(req.userId!, id, tenantId);
    return { revoked: true };
  }

  @Get(':id/overview')
  @RequirePermission('organization.read')
  async overview(@Req() req: AuthedRequest, @Param('id') id: string): Promise<OrganizationPropertyKpiDto[]> {
    return this.organizations.overview(req.userId!, id);
  }
}
