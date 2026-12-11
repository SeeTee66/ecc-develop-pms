import { Body, Controller, Get, Param, Patch, Req } from '@nestjs/common';
import type { Request } from 'express';
import { resolveGuestRequestRequest } from '@resmart/contracts';
import type { GuestRequestDto } from '@resmart/contracts';
import { RequirePermission } from '../auth/roles.guard';
import { ValidationError } from '../common/errors';
import { PortalService } from './portal.service';

type AuthedRequest = Request & { tenantId?: string; userId?: string };

/** Staff side of the portal: open pre-stay requests and their resolution. */
@Controller('requests')
export class RequestsController {
  constructor(private readonly portal: PortalService) {}

  @Get()
  @RequirePermission('requests.read')
  async list(@Req() req: AuthedRequest): Promise<(GuestRequestDto & { reservationId: string })[]> {
    return this.portal.listOpen(req.tenantId!);
  }

  @Patch(':id')
  @RequirePermission('requests.resolve')
  async resolve(@Req() req: AuthedRequest, @Param('id') id: string, @Body() raw: unknown): Promise<GuestRequestDto> {
    const parsed = resolveGuestRequestRequest.safeParse(raw);
    if (!parsed.success) throw new ValidationError(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
    return this.portal.resolve(req.tenantId!, req.userId, id, parsed.data);
  }
}
