import { Body, Controller, Get, HttpCode, Param, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { createRoomBlockRequest, releaseRoomBlockRequest } from '@resmart/contracts';
import type { PlanningDto, RoomBlockDto } from '@resmart/contracts';
import { RequirePermission } from '../auth/roles.guard';
import { ValidationError } from '../common/errors';
import { PlanningService } from './planning.service';

type AuthedRequest = Request & { tenantId?: string; userId?: string };

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

@Controller('planning')
export class PlanningController {
  constructor(private readonly planning: PlanningService) {}

  /** GET /planning?from=YYYY-MM-DD&to=YYYY-MM-DD — rooms × dates grid (exclusive `to`). */
  @Get()
  @RequirePermission('planning.read')
  async grid(@Req() req: AuthedRequest, @Query('from') from?: string, @Query('to') to?: string): Promise<PlanningDto> {
    if (!from || !ISO_DATE.test(from)) throw new ValidationError('from must be YYYY-MM-DD');
    if (!to || !ISO_DATE.test(to)) throw new ValidationError('to must be YYYY-MM-DD');
    if (to <= from) throw new ValidationError('to must be after from');
    return this.planning.grid(req.tenantId!, from, to);
  }

  @Get('blocks')
  @RequirePermission('planning.read')
  async blocks(@Req() req: AuthedRequest): Promise<RoomBlockDto[]> {
    return this.planning.listBlocks(req.tenantId!);
  }

  @Post('blocks')
  @RequirePermission('planning.block')
  async createBlock(@Req() req: AuthedRequest, @Body() raw: unknown): Promise<RoomBlockDto> {
    const parsed = createRoomBlockRequest.safeParse(raw);
    if (!parsed.success) throw new ValidationError(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
    return this.planning.block(req.tenantId!, req.userId, parsed.data);
  }

  @Post('blocks/:id/release')
  @HttpCode(200)
  @RequirePermission('planning.block')
  async release(@Req() req: AuthedRequest, @Param('id') id: string, @Body() raw: unknown): Promise<RoomBlockDto> {
    const parsed = releaseRoomBlockRequest.safeParse(raw);
    if (!parsed.success) throw new ValidationError(parsed.error.issues.map((i) => i.message).join('; '));
    return this.planning.release(req.tenantId!, req.userId, id, parsed.data);
  }
}
