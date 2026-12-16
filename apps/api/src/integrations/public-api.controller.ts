import { Body, Controller, Get, Headers, Post, Query, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { channelCancelRequest, channelReservationRequest, createReservationRequest, publicAvailabilityQuery } from '@resmart/contracts';
import type {
  AvailabilityDto,
  ChannelReservationResponse,
  PublicReservationDto,
  PublicReservationPageDto,
  PublicRoomPageDto
} from '@resmart/contracts';
import { Public } from '../auth/public.decorator';
import { ValidationError } from '../common/errors';
import { ApiKeyGuard, RequireApiScope, type ApiKeyRequest } from './api-key.guard';
import { PublicApiService } from './public-api.service';

const paginationQuery = z.object({
  page: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().positive().max(100).optional()
});

function invalid(error: { issues: { path: (string | number)[]; message: string }[] }): ValidationError {
  return new ValidationError(error.issues.map((i) => `${i.path.join('.') || '(query)'}: ${i.message}`).join('; '));
}

/**
 * Versioned public API (FR-25-04). Every route requires an API key with the
 * matching scope; tenant isolation still comes from RLS, never from the key.
 * Errors keep the platform envelope `{ code, message }`.
 */
@Controller('v1')
@Public()
@UseGuards(ApiKeyGuard)
export class PublicApiController {
  constructor(private readonly api: PublicApiService) {}

  @Get('rooms')
  @RequireApiScope('rooms:read')
  async rooms(@Req() req: ApiKeyRequest, @Query() query: unknown): Promise<PublicRoomPageDto> {
    const parsed = paginationQuery.safeParse(query);
    if (!parsed.success) throw invalid(parsed.error);
    return this.api.listRooms(req.tenantId!, parsed.data.page ?? 1, parsed.data.limit ?? 25);
  }

  @Get('reservations')
  @RequireApiScope('reservations:read')
  async reservations(@Req() req: ApiKeyRequest, @Query() query: unknown): Promise<PublicReservationPageDto> {
    const parsed = paginationQuery.safeParse(query);
    if (!parsed.success) throw invalid(parsed.error);
    return this.api.listReservations(req.tenantId!, parsed.data.page ?? 1, parsed.data.limit ?? 25);
  }

  @Post('reservations')
  @RequireApiScope('reservations:write')
  async createReservation(
    @Req() req: ApiKeyRequest,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body() raw: unknown
  ): Promise<PublicReservationDto> {
    const parsed = createReservationRequest.safeParse(raw);
    if (!parsed.success) throw invalid(parsed.error);
    return this.api.createReservation(req.tenantId!, idempotencyKey, parsed.data);
  }

  /** Inbound booking from a partner, keyed by (source, externalRef). */
  @Post('channel/reservations')
  @RequireApiScope('reservations:write')
  async channelReservation(@Req() req: ApiKeyRequest, @Body() raw: unknown): Promise<ChannelReservationResponse> {
    const parsed = channelReservationRequest.safeParse(raw);
    if (!parsed.success) throw invalid(parsed.error);
    return this.api.upsertChannelReservation(req.tenantId!, parsed.data);
  }

  @Post('channel/reservations/cancel')
  @RequireApiScope('reservations:write')
  async channelCancel(@Req() req: ApiKeyRequest, @Body() raw: unknown): Promise<ChannelReservationResponse> {
    const parsed = channelCancelRequest.safeParse(raw);
    if (!parsed.success) throw invalid(parsed.error);
    return this.api.cancelChannelReservation(req.tenantId!, parsed.data);
  }

  @Get('availability')
  @RequireApiScope('availability:read')
  async availability(@Req() req: ApiKeyRequest, @Query() query: unknown): Promise<AvailabilityDto> {
    const parsed = publicAvailabilityQuery.safeParse(query);
    if (!parsed.success) throw invalid(parsed.error);
    return this.api.availabilityQuery(req.tenantId!, parsed.data);
  }
}
