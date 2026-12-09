import { Body, Controller, Get, Headers, Param, Post, Query } from '@nestjs/common';
import { createHoldRequest, createPublicBookingRequest, isoDate } from '@resmart/contracts';
import type { BookingHoldDto, PublicAvailabilityDto, PublicBookingDto, PublicHotelDto } from '@resmart/contracts';
import { Public } from '../auth/public.decorator';
import { ValidationError } from '../common/errors';
import { PublicBookingService } from './public-booking.service';

/**
 * Anonymous booking surface (FR-09). No bearer token: the property is resolved
 * from the URL slug, and every write is bounded by a hold plus an idempotency key.
 */
@Public()
@Controller('public/hotels/:slug')
export class PublicBookingController {
  constructor(private readonly bookings: PublicBookingService) {}

  @Get()
  async hotel(@Param('slug') slug: string): Promise<PublicHotelDto> {
    return this.bookings.hotel(slug);
  }

  @Get('availability')
  async availability(
    @Param('slug') slug: string,
    @Query('from') from?: string,
    @Query('to') to?: string
  ): Promise<PublicAvailabilityDto> {
    if (!from || !isoDate.safeParse(from).success) throw new ValidationError('from must be YYYY-MM-DD');
    if (!to || !isoDate.safeParse(to).success) throw new ValidationError('to must be YYYY-MM-DD');
    if (to <= from) throw new ValidationError('to must be after from');
    return this.bookings.availability(slug, from, to);
  }

  @Post('holds')
  async hold(@Param('slug') slug: string, @Body() raw: unknown): Promise<BookingHoldDto> {
    const parsed = createHoldRequest.safeParse(raw);
    if (!parsed.success) throw new ValidationError(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
    return this.bookings.createHold(slug, parsed.data);
  }

  @Post('bookings')
  async book(
    @Param('slug') slug: string,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body() raw: unknown
  ): Promise<PublicBookingDto> {
    if (!idempotencyKey || idempotencyKey.trim().length < 8) {
      throw new ValidationError('Idempotency-Key header is required (min 8 chars)');
    }
    const parsed = createPublicBookingRequest.safeParse(raw);
    if (!parsed.success) throw new ValidationError(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
    return this.bookings.book(slug, idempotencyKey.trim(), parsed.data);
  }
}
