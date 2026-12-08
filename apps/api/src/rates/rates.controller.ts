import { Body, Controller, Get, HttpCode, Param, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { createRatePlanRequest, isoDate } from '@resmart/contracts';
import type { RatePlanDto, RateQuoteDto } from '@resmart/contracts';
import { RequirePermission } from '../auth/roles.guard';
import { ValidationError } from '../common/errors';
import { RatesService } from './rates.service';

type AuthedRequest = Request & { tenantId?: string; userId?: string };

@Controller('rates')
export class RatesController {
  constructor(private readonly rates: RatesService) {}

  @Post()
  @RequirePermission('rates.create')
  async create(@Req() req: AuthedRequest, @Body() raw: unknown): Promise<RatePlanDto> {
    const parsed = createRatePlanRequest.safeParse(raw);
    if (!parsed.success) throw new ValidationError(parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; '));
    return this.rates.create(req.tenantId!, req.userId, parsed.data);
  }

  @Get()
  @RequirePermission('rates.list')
  async list(@Req() req: AuthedRequest, @Query('includeInactive') includeInactive?: string): Promise<RatePlanDto[]> {
    return this.rates.list(req.tenantId!, { includeInactive: includeInactive === 'true' });
  }

  @Post(':id/deactivate')
  @HttpCode(200)
  @RequirePermission('rates.deactivate')
  async deactivate(@Req() req: AuthedRequest, @Param('id') id: string, @Body() raw: unknown): Promise<RatePlanDto> {
    const body = raw as { reason?: unknown } | undefined;
    const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';
    if (!reason) throw new ValidationError('reason is mandatory to deactivate a rate plan (spec §3.2)');
    return this.rates.deactivate(req.tenantId!, req.userId, id, reason);
  }

  @Get('quote')
  @RequirePermission('rates.quote')
  async quote(
    @Req() req: AuthedRequest,
    @Query('roomId') roomId?: string,
    @Query('checkIn') checkIn?: string,
    @Query('checkOut') checkOut?: string
  ): Promise<RateQuoteDto> {
    if (!roomId) throw new ValidationError('roomId is required');
    if (!checkIn || !isoDate.safeParse(checkIn).success) throw new ValidationError('checkIn must be YYYY-MM-DD');
    if (!checkOut || !isoDate.safeParse(checkOut).success) throw new ValidationError('checkOut must be YYYY-MM-DD');
    return this.rates.quote(req.tenantId!, roomId, checkIn, checkOut);
  }
}
