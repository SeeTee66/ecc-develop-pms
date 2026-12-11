import { Body, Controller, Delete, Get, HttpCode, Param, Put, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { isoDate, restrictionChannelSchema, upsertDateRestrictionRequest } from '@resmart/contracts';
import type {
  DateRestrictionCheckDto,
  DateRestrictionDto,
  RestrictionChannel
} from '@resmart/contracts';
import { RequirePermission } from '../auth/roles.guard';
import { ValidationError } from '../common/errors';
import { RestrictionsService } from './restrictions.service';

type AuthedRequest = Request & { tenantId?: string; userId?: string };

@Controller('restrictions')
export class RestrictionsController {
  constructor(private readonly restrictions: RestrictionsService) {}

  @Get()
  @RequirePermission('restrictions.read')
  async list(
    @Req() req: AuthedRequest,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('roomId') roomId?: string
  ): Promise<DateRestrictionDto[]> {
    if (!from || !isoDate.safeParse(from).success) throw new ValidationError('from must be YYYY-MM-DD');
    if (!to || !isoDate.safeParse(to).success) throw new ValidationError('to must be YYYY-MM-DD');
    if (to < from) throw new ValidationError('to must not precede from');
    return this.restrictions.list(req.tenantId!, { from, to, roomId });
  }

  @Put()
  @HttpCode(200)
  @RequirePermission('restrictions.manage')
  async upsert(@Req() req: AuthedRequest, @Body() raw: unknown): Promise<DateRestrictionDto> {
    const parsed = upsertDateRestrictionRequest.safeParse(raw);
    if (!parsed.success) {
      throw new ValidationError(parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; '));
    }
    return this.restrictions.upsert(req.tenantId!, req.userId, parsed.data);
  }

  @Delete(':id')
  @HttpCode(200)
  @RequirePermission('restrictions.manage')
  async remove(@Req() req: AuthedRequest, @Param('id') id: string, @Body() raw: unknown): Promise<{ id: string; removed: true }> {
    const body = raw as { reason?: unknown } | undefined;
    const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';
    if (!reason) throw new ValidationError('reason is mandatory to remove a restriction (spec §3.2)');
    return this.restrictions.remove(req.tenantId!, req.userId, id, reason);
  }

  @Get('check')
  @RequirePermission('restrictions.read')
  async check(
    @Req() req: AuthedRequest,
    @Query('roomId') roomId?: string,
    @Query('checkIn') checkIn?: string,
    @Query('checkOut') checkOut?: string,
    @Query('channel') channel?: string
  ): Promise<DateRestrictionCheckDto> {
    if (!roomId) throw new ValidationError('roomId is required');
    if (!checkIn || !isoDate.safeParse(checkIn).success) throw new ValidationError('checkIn must be YYYY-MM-DD');
    if (!checkOut || !isoDate.safeParse(checkOut).success) throw new ValidationError('checkOut must be YYYY-MM-DD');
    const parsedChannel = restrictionChannelSchema.safeParse(channel ?? 'direct');
    if (!parsedChannel.success) throw new ValidationError('channel must be all, direct or booking_engine');
    return this.restrictions.check(req.tenantId!, {
      roomId,
      checkIn,
      checkOut,
      channel: parsedChannel.data as RestrictionChannel
    });
  }
}
