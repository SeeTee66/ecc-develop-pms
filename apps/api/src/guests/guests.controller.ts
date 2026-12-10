import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { createGuestRequest, setGuestConsentRequest, updateGuestRequest } from '@resmart/contracts';
import type { GuestDto } from '@resmart/contracts';
import { RequirePermission } from '../auth/roles.guard';
import { ValidationError } from '../common/errors';
import { GuestsService } from './guests.service';

type AuthedRequest = Request & { tenantId?: string; userId?: string };

@Controller('guests')
export class GuestsController {
  constructor(private readonly guests: GuestsService) {}

  @Get()
  @RequirePermission('guests.read')
  async list(@Req() req: AuthedRequest, @Query('q') q?: string): Promise<GuestDto[]> {
    return this.guests.list(req.tenantId!, q);
  }

  @Get(':id')
  @RequirePermission('guests.read')
  async get(@Req() req: AuthedRequest, @Param('id') id: string): Promise<GuestDto> {
    return this.guests.get(req.tenantId!, id);
  }

  @Post()
  @RequirePermission('guests.write')
  async create(@Req() req: AuthedRequest, @Body() raw: unknown): Promise<GuestDto> {
    const parsed = createGuestRequest.safeParse(raw);
    if (!parsed.success) throw new ValidationError(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
    return this.guests.create(req.tenantId!, req.userId, parsed.data);
  }

  @Patch(':id')
  @RequirePermission('guests.write')
  async update(@Req() req: AuthedRequest, @Param('id') id: string, @Body() raw: unknown): Promise<GuestDto> {
    const parsed = updateGuestRequest.safeParse(raw);
    if (!parsed.success) throw new ValidationError(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
    return this.guests.update(req.tenantId!, req.userId, id, parsed.data);
  }

  @Patch(':id/consent')
  @RequirePermission('guests.write')
  async consent(@Req() req: AuthedRequest, @Param('id') id: string, @Body() raw: unknown): Promise<GuestDto> {
    const parsed = setGuestConsentRequest.safeParse(raw);
    if (!parsed.success) throw new ValidationError(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
    return this.guests.setConsent(req.tenantId!, req.userId, id, parsed.data);
  }

  /** GDPR erasure: identity dropped, stay history kept. */
  @Delete(':id')
  @RequirePermission('guests.erase')
  async anonymise(@Req() req: AuthedRequest, @Param('id') id: string): Promise<GuestDto> {
    return this.guests.anonymise(req.tenantId!, req.userId, id);
  }
}
