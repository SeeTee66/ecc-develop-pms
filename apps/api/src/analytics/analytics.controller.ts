import { Controller, Get, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { isoDate } from '@resmart/contracts';
import type { AnalyticsDto } from '@resmart/contracts';
import { RequirePermission } from '../auth/roles.guard';
import { ValidationError } from '../common/errors';
import { AnalyticsService } from './analytics.service';

type AuthedRequest = Request & { tenantId?: string };

@Controller('analytics')
export class AnalyticsController {
  constructor(private readonly analytics: AnalyticsService) {}

  /** Occupancy, ADR and RevPAR for a business-date window (T2.6). */
  @Get('kpis')
  @RequirePermission('analytics.read')
  async kpis(
    @Req() req: AuthedRequest,
    @Query('from') from?: string,
    @Query('to') to?: string
  ): Promise<AnalyticsDto> {
    if (!from || !isoDate.safeParse(from).success) throw new ValidationError('from must be YYYY-MM-DD');
    if (!to || !isoDate.safeParse(to).success) throw new ValidationError('to must be YYYY-MM-DD');
    if (to <= from) throw new ValidationError('to must be after from');
    return this.analytics.kpis(req.tenantId!, from, to);
  }
}
