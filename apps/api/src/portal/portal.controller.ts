import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { createPortalRequest, portalPreferencesRequest, portalUpsellPurchaseRequest } from '@resmart/contracts';
import type { GuestRequestDto, StayPortalDto, UpsellSaleDto } from '@resmart/contracts';
import { Public } from '../auth/public.decorator';
import { ValidationError } from '../common/errors';
import { PortalService } from './portal.service';

/**
 * Anonymous guest surface (FR-13): one reservation, one token, no login. The token
 * lives in the confirmation link; it cannot be enumerated.
 */
@Public()
@Controller('public/stay')
export class PortalController {
  constructor(private readonly portal: PortalService) {}

  @Get(':token')
  async stay(@Param('token') token: string): Promise<StayPortalDto> {
    return this.portal.stay(token);
  }

  @Post(':token/preferences')
  async preferences(@Param('token') token: string, @Body() raw: unknown): Promise<StayPortalDto> {
    const parsed = portalPreferencesRequest.safeParse(raw);
    if (!parsed.success) throw new ValidationError(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
    return this.portal.setPreferences(token, parsed.data);
  }

  /** FR-15-03/04: the guest orders an offer; it posts one charge on the room folio. */
  @Post(':token/upsells')
  async purchaseUpsell(@Param('token') token: string, @Body() raw: unknown): Promise<UpsellSaleDto> {
    const parsed = portalUpsellPurchaseRequest.safeParse(raw);
    if (!parsed.success) throw new ValidationError(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
    return this.portal.purchaseUpsell(token, parsed.data);
  }

  @Post(':token/requests')
  async request(@Param('token') token: string, @Body() raw: unknown): Promise<GuestRequestDto> {
    const parsed = createPortalRequest.safeParse(raw);
    if (!parsed.success) throw new ValidationError(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
    return this.portal.addRequest(token, parsed.data);
  }
}
