import { Body, Controller, Get, HttpCode, Param, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { assignTaskRequest, completeTaskRequest, createTaskRequest, taskStateSchema } from '@resmart/contracts';
import type { TaskDto } from '@resmart/contracts';
import { RequirePermission } from '../auth/roles.guard';
import { ValidationError } from '../common/errors';
import { TasksService } from './tasks.service';

type AuthedRequest = Request & { tenantId?: string; userId?: string };

@Controller('tasks')
export class TasksController {
  constructor(private readonly tasks: TasksService) {}

  @Get()
  @RequirePermission('housekeeping.read')
  async list(@Req() req: AuthedRequest, @Query('state') state?: string): Promise<TaskDto[]> {
    if (state && !taskStateSchema.safeParse(state).success) throw new ValidationError('state must be pending, in_progress or done');
    return this.tasks.list(req.tenantId!, state as 'pending' | 'in_progress' | 'done' | undefined);
  }

  @Post()
  @RequirePermission('housekeeping.create')
  async create(@Req() req: AuthedRequest, @Body() raw: unknown): Promise<TaskDto> {
    const parsed = createTaskRequest.safeParse(raw);
    if (!parsed.success) throw new ValidationError(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
    return this.tasks.create(req.tenantId!, req.userId, parsed.data);
  }

  @Post(':id/assign')
  @HttpCode(200)
  @RequirePermission('housekeeping.assign')
  async assign(@Req() req: AuthedRequest, @Param('id') id: string, @Body() raw: unknown): Promise<TaskDto> {
    const parsed = assignTaskRequest.safeParse(raw);
    if (!parsed.success) throw new ValidationError(parsed.error.issues.map((i) => i.message).join('; '));
    return this.tasks.assign(req.tenantId!, req.userId, id, parsed.data);
  }

  @Post(':id/complete')
  @HttpCode(200)
  @RequirePermission('housekeeping.complete')
  async complete(@Req() req: AuthedRequest, @Param('id') id: string, @Body() raw: unknown): Promise<TaskDto> {
    const parsed = completeTaskRequest.safeParse(raw ?? {});
    if (!parsed.success) throw new ValidationError(parsed.error.issues.map((i) => i.message).join('; '));
    return this.tasks.complete(req.tenantId!, req.userId, id, parsed.data);
  }
}
