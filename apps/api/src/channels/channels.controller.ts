import { Body, Controller, Get, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { channelPushRequest, isoDate } from '@resmart/contracts';
import type { ChannelPushDto, ChannelPushResultDto } from '@resmart/contracts';
import { RequirePermission } from '../auth/roles.guard';
import { ValidationError } from '../common/errors';
import { ChannelsService } from './channels.service';

type AuthedRequest = Request & { tenantId?: string; userId?: string };

@Controller('channels')
export class ChannelsController {
  constructor(private readonly channels: ChannelsService) {}

  /** Push ARI (availability + rate per room per night) to the channel manager. */
  @Post('push')
  @RequirePermission('channels.push')
  async push(@Req() req: AuthedRequest, @Body() raw: unknown): Promise<ChannelPushResultDto> {
    const parsed = channelPushRequest.safeParse(raw);
    if (!parsed.success) throw new ValidationError(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
    return this.channels.push(req.tenantId!, req.userId, parsed.data);
  }

  @Get('pushes')
  @RequirePermission('channels.read')
  async list(
    @Req() req: AuthedRequest,
    @Query('from') from?: string,
    @Query('to') to?: string
  ): Promise<ChannelPushDto[]> {
    if (!from || !isoDate.safeParse(from).success) throw new ValidationError('from must be YYYY-MM-DD');
    if (!to || !isoDate.safeParse(to).success) throw new ValidationError('to must be YYYY-MM-DD');
    if (to <= from) throw new ValidationError('to must be after from');
    return this.channels.list(req.tenantId!, from, to);
  }
}
