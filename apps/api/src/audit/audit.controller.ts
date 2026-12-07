import { Controller, Get, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { ValidationError } from '../common/errors';
import { AuditService } from './audit.service';

type AuthedRequest = Request & { tenantId?: string };

@Controller('audit')
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Get()
  async list(
    @Req() req: AuthedRequest,
    @Query('entityType') entityType?: string,
    @Query('entityId') entityId?: string,
    @Query('limit') limitRaw?: string
  ) {
    let limit: number | undefined;
    if (limitRaw !== undefined) {
      limit = Number(limitRaw);
      if (!Number.isInteger(limit) || limit < 1) throw new ValidationError('limit must be a positive integer');
    }
    return this.audit.list(req.tenantId!, { entityType, entityId, limit });
  }
}
