import { Body, Controller, Get, HttpCode, Post, Query, Req } from '@nestjs/common';
import { closeBusinessDateRequest } from '@resmart/contracts';
import type { CloseRunDto } from '@resmart/contracts';
import { CloseService } from './close.service';
import { RequirePermission } from '../auth/roles.guard';
import type { AuthedRequest } from '../auth/auth.guard';
import { ValidationError } from '../common/errors';

/**
 * Business-date close (spec §3.3, FR-04-06, E2E-08).
 * POST /close — run (or resume) the close; body may be `{}` to close the current date.
 * GET  /close — the current close state (nothing in flight -> 200 with null).
 */
@Controller('close')
export class CloseController {
  constructor(private readonly close: CloseService) {}

  @Post()
  @HttpCode(200)
  @RequirePermission('close.run')
  async run(@Req() req: AuthedRequest, @Body() raw: unknown): Promise<CloseRunDto> {
    const parsed = closeBusinessDateRequest.safeParse(raw ?? {});
    if (!parsed.success) {
      throw new ValidationError(parsed.error.issues.map((i) => i.message).join('; '));
    }
    return this.close.close(req.tenantId!, req.userId!, parsed.data.businessDate);
  }

  @Get()
  @RequirePermission('close.get')
  async status(@Req() req: AuthedRequest, @Query('businessDate') date?: string): Promise<CloseRunDto | null> {
    if (date !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new ValidationError(`invalid businessDate: ${date}`);
    }
    return this.close.status(req.tenantId!, date);
  }
}
