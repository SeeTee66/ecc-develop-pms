import { Body, Controller, Get, Param, Patch, Post, Req } from '@nestjs/common';
import { createReservationRequest, updateReservationStateRequest } from '@resmart/contracts';
import type { CancellationQuoteDto, ReservationDto, ReservationPriceDto } from '@resmart/contracts';
import { ValidationError } from '../common/errors';
import type { AuthedRequest } from '../auth/auth.guard';
import { RequirePermission } from '../auth/roles.guard';
import { ReservationService } from './reservation.service';

@Controller('reservations')
export class ReservationController {
  constructor(private readonly reservations: ReservationService) {}

  /** Create a provisional reservation; the room must be sellable for the whole stay (spec §3.2). */
  @Post()
  async create(@Req() req: AuthedRequest, @Body() raw: unknown): Promise<ReservationDto> {
    const body = createReservationRequest.parse(raw);
    return this.reservations.create(req.tenantId!, req.userId, body);
  }

  @Get()
  async list(@Req() req: AuthedRequest): Promise<ReservationDto[]> {
    return this.reservations.list(req.tenantId!);
  }

  @Get(':id')
  async get(@Req() req: AuthedRequest, @Param('id') id: string): Promise<ReservationDto> {
    return this.reservations.get(req.tenantId!, id);
  }

  /** What cancelling today would cost, against the snapshotted terms (T2). */
  @Get(':id/cancellation-quote')
  @RequirePermission('reservations.get')
  async cancellationQuote(@Req() req: AuthedRequest, @Param('id') id: string): Promise<CancellationQuoteDto> {
    return this.reservations.cancellationQuote(req.tenantId!, id);
  }

  /** Immutable price snapshot of the sale (T1.2, FR-05-01). */
  @Get(':id/price')
  @RequirePermission('reservations.get')
  async price(@Req() req: AuthedRequest, @Param('id') id: string): Promise<ReservationPriceDto> {
    return this.reservations.price(req.tenantId!, id);
  }

  /** State machine: { to: <state>, reason? } — confirm / cancel / no-show (spec §3.1). */
  @Patch(':id/state')
  async transition(@Req() req: AuthedRequest, @Param('id') id: string, @Body() raw: unknown): Promise<ReservationDto> {
    const parsed = updateReservationStateRequest.safeParse(raw);
    if (!parsed.success) throw new ValidationError(parsed.error.issues.map((i) => i.message).join('; '));
    return this.reservations.transition(req.tenantId!, req.userId, id, parsed.data);
  }
}
