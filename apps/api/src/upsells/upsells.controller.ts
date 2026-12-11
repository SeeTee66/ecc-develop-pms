import { Body, Controller, Get, Param, Patch, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { createUpsellOfferRequest, sellUpsellRequest } from '@resmart/contracts';
import type { UpsellOfferDto, UpsellSaleDto } from '@resmart/contracts';
import { RequirePermission } from '../auth/roles.guard';
import { ValidationError } from '../common/errors';
import { UpsellsService } from './upsells.service';

type AuthedRequest = Request & { tenantId?: string; userId?: string };

@Controller('upsells')
export class UpsellsController {
  constructor(private readonly upsells: UpsellsService) {}

  @Get()
  @RequirePermission('upsells.read')
  async list(@Req() req: AuthedRequest, @Query('active') active?: string): Promise<UpsellOfferDto[]> {
    return this.upsells.list(req.tenantId!, active === '1' || active === 'true');
  }

  @Post()
  @RequirePermission('upsells.manage')
  async create(@Req() req: AuthedRequest, @Body() raw: unknown): Promise<UpsellOfferDto> {
    const parsed = createUpsellOfferRequest.safeParse(raw);
    if (!parsed.success) throw new ValidationError(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
    return this.upsells.createOffer(req.tenantId!, req.userId, parsed.data);
  }

  @Patch(':id/deactivate')
  @RequirePermission('upsells.manage')
  async deactivate(@Req() req: AuthedRequest, @Param('id') id: string): Promise<UpsellOfferDto> {
    return this.upsells.deactivate(req.tenantId!, req.userId, id);
  }

  /** Sell an offer to an in-house stay: posts the charge on the open folio. */
  @Post('sell')
  @RequirePermission('upsells.sell')
  async sell(@Req() req: AuthedRequest, @Body() raw: unknown): Promise<UpsellSaleDto> {
    const parsed = sellUpsellRequest.safeParse(raw);
    if (!parsed.success) throw new ValidationError(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
    return this.upsells.sell(req.tenantId!, req.userId, parsed.data.stayId, parsed.data.offerId);
  }
}
