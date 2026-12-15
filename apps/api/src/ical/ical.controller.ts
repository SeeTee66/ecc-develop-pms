import { Body, Controller, Delete, Get, Param, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { createIcalExportRequest, createIcalImportRequest } from '@resmart/contracts';
import type { CreateIcalExportResponse, IcalFeedDto, IcalSyncResultDto } from '@resmart/contracts';
import { RequirePermission } from '../auth/roles.guard';
import { ValidationError } from '../common/errors';
import { IcalService } from './ical.service';

type AuthedRequest = Request & { tenantId?: string; userId?: string };

/**
 * iCal bridge management (T2.2b). Export feeds are read-only for OTAs; import
 * feeds are pulled on demand (and by the scheduler) into room blocks.
 */
@Controller('ical')
export class IcalController {
  constructor(private readonly ical: IcalService) {}

  @Get('feeds')
  @RequirePermission('channels.read')
  async list(@Req() req: AuthedRequest): Promise<IcalFeedDto[]> {
    return this.ical.list(req.tenantId!);
  }

  /** Creates a public .ics link for one room; the token is returned once. */
  @Post('feeds/export')
  @RequirePermission('channels.push')
  async createExport(@Req() req: AuthedRequest, @Body() raw: unknown): Promise<CreateIcalExportResponse> {
    const parsed = createIcalExportRequest.safeParse(raw);
    if (!parsed.success) throw new ValidationError(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
    return this.ical.createExport(req.tenantId!, req.userId, parsed.data);
  }

  @Post('feeds/import')
  @RequirePermission('channels.push')
  async createImport(@Req() req: AuthedRequest, @Body() raw: unknown): Promise<IcalFeedDto> {
    const parsed = createIcalImportRequest.safeParse(raw);
    if (!parsed.success) throw new ValidationError(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
    return this.ical.createImport(req.tenantId!, req.userId, parsed.data);
  }

  @Post('feeds/:id/sync')
  @RequirePermission('channels.push')
  async sync(@Req() req: AuthedRequest, @Param('id') id: string): Promise<IcalSyncResultDto> {
    return this.ical.sync(req.tenantId!, req.userId, id);
  }

  @Delete('feeds/:id')
  @RequirePermission('channels.push')
  async remove(@Req() req: AuthedRequest, @Param('id') id: string): Promise<{ removed: true }> {
    return this.ical.remove(req.tenantId!, req.userId, id);
  }
}
