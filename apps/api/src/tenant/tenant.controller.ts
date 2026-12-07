import { Body, Controller, Post } from '@nestjs/common';
import { createTenantRequest } from '@resmart/contracts';
import type { TenantDto } from '@resmart/contracts';
import { TenantService } from './tenant.service';
import { Public } from '../auth/public.decorator';
import { ValidationError, DomainError } from '../common/errors';

/**
 * POST /tenants — bootstrap a new tenant (T0).
 * Gated by ALLOW_TENANT_BOOTSTRAP=true; disabled in production (see increment report).
 */
@Controller('tenants')
export class TenantController {
  constructor(private readonly tenants: TenantService) {}

  @Post()
  @Public()
  async create(@Body() raw: unknown): Promise<TenantDto & { token: string }> {
    if (process.env.ALLOW_TENANT_BOOTSTRAP !== 'true') {
      throw new DomainError('BOOTSTRAP_DISABLED', 'tenant bootstrap is disabled in this environment');
    }
    const parsed = createTenantRequest.safeParse(raw);
    if (!parsed.success) {
      throw new ValidationError(parsed.error.issues.map((i) => i.message).join('; '));
    }
    return this.tenants.create(parsed.data);
  }
}
