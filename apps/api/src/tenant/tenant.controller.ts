import { Body, Controller, HttpException, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { createTenantRequest } from '@resmart/contracts';
import type { TenantDto } from '@resmart/contracts';
import { TenantService } from './tenant.service';
import { TenantBootstrapRateLimiter } from './bootstrap-rate-limit';
import { Public } from '../auth/public.decorator';
import { ValidationError, DomainError } from '../common/errors';

/**
 * POST /tenants — bootstrap a new tenant (T0).
 * Gated by ALLOW_TENANT_BOOTSTRAP=true; disabled in production (see increment report).
 * Attempts are rate-limited per IP (10 per 15 minutes, 429 + Retry-After) so the
 * unauthenticated endpoint cannot be used to mint tenants without bound once it is
 * exposed (X.2 follow-up, docs/security-review.md §5).
 */
@Controller('tenants')
export class TenantController {
  constructor(
    private readonly tenants: TenantService,
    private readonly bootstrapLimiter: TenantBootstrapRateLimiter
  ) {}

  @Post()
  @Public()
  async create(
    @Body() raw: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response
  ): Promise<TenantDto & { token: string }> {
    if (process.env.ALLOW_TENANT_BOOTSTRAP !== 'true') {
      throw new DomainError('BOOTSTRAP_DISABLED', 'tenant bootstrap is disabled in this environment');
    }
    const ip = req.ip ?? req.socket.remoteAddress ?? 'unknown';
    const wait = this.bootstrapLimiter.blockedFor(ip);
    if (wait > 0) {
      res.setHeader('Retry-After', String(wait));
      throw new HttpException({ code: 'RATE_LIMITED', message: 'too many tenant bootstrap attempts, retry later' }, 429);
    }
    this.bootstrapLimiter.recordAttempt(ip);
    const parsed = createTenantRequest.safeParse(raw);
    if (!parsed.success) {
      throw new ValidationError(parsed.error.issues.map((i) => i.message).join('; '));
    }
    return this.tenants.create(parsed.data);
  }
}
