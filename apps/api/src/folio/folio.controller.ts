import { Body, Controller, Get, HttpCode, Param, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { addFolioMovementRequest, closeFolioRequest, openFolioRequest } from '@resmart/contracts';
import type { FolioDto } from '@resmart/contracts';
import { RequirePermission } from '../auth/roles.guard';
import { ValidationError } from '../common/errors';
import { FolioService } from './folio.service';

type AuthedRequest = Request & { tenantId?: string; userId?: string };

@Controller('folios')
export class FolioController {
  constructor(private readonly folios: FolioService) {}

  @Get()
  @RequirePermission('folios.read')
  async list(@Req() req: AuthedRequest, @Query('status') status?: string): Promise<FolioDto[]> {
    if (status && status !== 'open' && status !== 'closed') throw new ValidationError('status must be open or closed');
    return this.folios.list(req.tenantId!, status as 'open' | 'closed' | undefined);
  }

  /** Open (or reopen idempotently) the folio of a stay and post its nights once. */
  @Post()
  @HttpCode(200)
  @RequirePermission('folios.open')
  async open(@Req() req: AuthedRequest, @Body() raw: unknown): Promise<FolioDto> {
    const parsed = openFolioRequest.safeParse(raw);
    if (!parsed.success) throw new ValidationError(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
    return this.folios.open(req.tenantId!, req.userId, parsed.data.stayId);
  }

  @Get('by-stay/:stayId')
  @RequirePermission('folios.read')
  async byStay(@Req() req: AuthedRequest, @Param('stayId') stayId: string): Promise<FolioDto> {
    return this.folios.byStay(req.tenantId!, stayId);
  }

  @Post(':id/movements')
  @HttpCode(200)
  @RequirePermission('folios.post')
  async addMovement(@Req() req: AuthedRequest, @Param('id') id: string, @Body() raw: unknown): Promise<FolioDto> {
    const parsed = addFolioMovementRequest.safeParse(raw);
    if (!parsed.success) throw new ValidationError(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
    return this.folios.addMovement(req.tenantId!, req.userId, id, parsed.data);
  }

  @Post(':id/close')
  @HttpCode(200)
  @RequirePermission('folios.close')
  async close(@Req() req: AuthedRequest, @Param('id') id: string, @Body() raw: unknown): Promise<FolioDto> {
    const parsed = closeFolioRequest.safeParse(raw);
    if (!parsed.success) throw new ValidationError(parsed.error.issues.map((i) => i.message).join('; '));
    return this.folios.close(req.tenantId!, req.userId, id, parsed.data);
  }
}
