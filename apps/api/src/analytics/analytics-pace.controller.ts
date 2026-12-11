import { Controller, Get, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { isoDate } from '@resmart/contracts';
import type { AnalyticsPaceDto } from '@resmart/contracts';
import { RequirePermission } from '../auth/roles.guard';
import { ValidationError } from '../common/errors';
import { AnalyticsService } from './analytics.service';

type AuthedRequest = Request & { tenantId?: string };

@Controller('analytics')
export class AnalyticsPaceController {
  constructor(private readonly analytics: AnalyticsService) {}

  /**
   * On-the-books and pickup (T3.2): what is already sold for a future window and
   * how much of it was picked up in the recent window. Read-only projection —
   * no optimisation, no automatic price changes.
   */
  @Get('pace')
  @RequirePermission('analytics.read')
  async pace(
    @Req() req: AuthedRequest,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('windowDays') windowDays?: string
  ): Promise<AnalyticsPaceDto> {
    if (!from || !isoDate.safeParse(from).success) throw new ValidationError('from must be YYYY-MM-DD');
    if (!to || !isoDate.safeParse(to).success) throw new ValidationError('to must be YYYY-MM-DD');
    if (to <= from) throw new ValidationError('to must be after from');
    const days = windowDays ? Number.parseInt(windowDays, 10) : 7;
    if (!Number.isFinite(days) || days < 1 || days > 90) throw new ValidationError('windowDays must be between 1 and 90');
    return this.analytics.pace(req.tenantId!, from, to, days);
  }
}
