import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import {
  createMaintenanceTicketRequest,
  maintenanceStateSchema,
  updateMaintenanceTicketRequest
} from '@resmart/contracts';
import type { MaintenanceTicketDto } from '@resmart/contracts';
import { RequirePermission } from '../auth/roles.guard';
import { ValidationError } from '../common/errors';
import { MaintenanceService } from './maintenance.service';

type AuthedRequest = Request & { tenantId?: string; userId?: string };

@Controller('maintenance')
export class MaintenanceController {
  constructor(private readonly maintenance: MaintenanceService) {}

  @Get()
  @RequirePermission('maintenance.read')
  async list(@Req() req: AuthedRequest, @Query('state') state?: string): Promise<MaintenanceTicketDto[]> {
    if (state && !maintenanceStateSchema.safeParse(state).success) {
      throw new ValidationError('state must be open, in_progress or resolved');
    }
    return this.maintenance.list(req.tenantId!, state as 'open' | 'in_progress' | 'resolved' | undefined);
  }

  @Post()
  @RequirePermission('maintenance.create')
  async create(@Req() req: AuthedRequest, @Body() raw: unknown): Promise<MaintenanceTicketDto> {
    const parsed = createMaintenanceTicketRequest.safeParse(raw);
    if (!parsed.success) throw new ValidationError(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
    return this.maintenance.create(req.tenantId!, req.userId, parsed.data);
  }

  @Patch(':id')
  @HttpCode(200)
  @RequirePermission('maintenance.update')
  async update(@Req() req: AuthedRequest, @Param('id') id: string, @Body() raw: unknown): Promise<MaintenanceTicketDto> {
    const parsed = updateMaintenanceTicketRequest.safeParse(raw);
    if (!parsed.success) throw new ValidationError(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
    return this.maintenance.update(req.tenantId!, req.userId, id, parsed.data);
  }
}
