import { Body, Controller, Get, Param, Patch, Post, Req } from '@nestjs/common';
import { createStayRequest, updateStayStateRequest } from '@resmart/contracts';
import type { StayDto } from '@resmart/contracts';
import { ValidationError } from '../common/errors';
import type { AuthedRequest } from '../auth/auth.guard';
import { StayService } from './stay.service';

@Controller('stays')
export class StayController {
  constructor(private readonly stays: StayService) {}

  /** Open a stay from a confirmed reservation (spec §3.2). */
  @Post()
  async create(@Req() req: AuthedRequest, @Body() raw: unknown): Promise<StayDto> {
    const body = createStayRequest.parse(raw);
    return this.stays.create(req.tenantId!, req.userId, body);
  }

  @Get()
  async list(@Req() req: AuthedRequest): Promise<StayDto[]> {
    return this.stays.list(req.tenantId!);
  }

  @Get(':id')
  async get(@Req() req: AuthedRequest, @Param('id') id: string): Promise<StayDto> {
    return this.stays.get(req.tenantId!, id);
  }

  /** Check-in / check-out: { to: 'in_house' | 'finished', reason? } (spec §3.2). */
  @Patch(':id/state')
  async transition(@Req() req: AuthedRequest, @Param('id') id: string, @Body() raw: unknown): Promise<StayDto> {
    const parsed = updateStayStateRequest.safeParse(raw);
    if (!parsed.success) throw new ValidationError(parsed.error.issues.map((i) => i.message).join('; '));
    return this.stays.transition(req.tenantId!, req.userId, id, parsed.data);
  }
}
