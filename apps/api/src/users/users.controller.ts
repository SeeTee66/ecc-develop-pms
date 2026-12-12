import { Body, Controller, Get, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { createUserRequest } from '@resmart/contracts';
import type { UserDto } from '@resmart/contracts';
import { RequirePermission } from '../auth/roles.guard';
import { ValidationError } from '../common/errors';
import { UsersService } from './users.service';

type AuthedRequest = Request & { tenantId?: string; userId?: string };

@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  @RequirePermission('users.read')
  async list(@Req() req: AuthedRequest): Promise<UserDto[]> {
    return this.users.list(req.tenantId!);
  }

  @Post()
  @RequirePermission('users.manage')
  async create(@Req() req: AuthedRequest, @Body() raw: unknown): Promise<UserDto> {
    const parsed = createUserRequest.safeParse(raw);
    if (!parsed.success) {
      throw new ValidationError(parsed.error.issues.map((i) => i.path.join('.') + ': ' + i.message).join('; '));
    }
    return this.users.create(req.tenantId!, req.userId, parsed.data);
  }
}
