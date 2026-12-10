import { Controller, Get, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { RequirePermission } from '../auth/roles.guard';
import { EmailsService, type EmailLogDto } from './emails.service';

type AuthedRequest = Request & { tenantId?: string };

/** Read-only view of what the PMS tried to send (sandbox: status 'recorded'). */
@Controller('emails')
export class EmailsController {
  constructor(private readonly emails: EmailsService) {}

  @Get()
  @RequirePermission('emails.read')
  async list(@Req() req: AuthedRequest, @Query('limit') limit?: string): Promise<EmailLogDto[]> {
    const parsed = limit ? Number.parseInt(limit, 10) : 20;
    return this.emails.list(req.tenantId!, Number.isFinite(parsed) ? Math.min(Math.max(parsed, 1), 100) : 20);
  }
}
