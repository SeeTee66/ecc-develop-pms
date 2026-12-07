import { Controller, Get, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { ValidationError } from '../common/errors';
import type { AvailabilityDto } from '@resmart/contracts';
import { AvailabilityService } from './availability.service';

type AuthedRequest = Request & { tenantId?: string };

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'expected YYYY-MM-DD');

const availabilityQuery = z
  .object({ from: dateStr, to: dateStr, roomId: z.string().uuid().optional() })
  .refine((q) => q.to > q.from, { message: 'to must be after from' });

@Controller('availability')
export class AvailabilityController {
  constructor(private readonly availability: AvailabilityService) {}

  /** GET /availability?from=YYYY-MM-DD&to=YYYY-MM-DD[&roomId=uuid] — per-room sellability for the window. */
  @Get()
  async check(@Req() req: AuthedRequest, @Query() raw: unknown): Promise<AvailabilityDto> {
    const parsed = availabilityQuery.safeParse(raw);
    if (!parsed.success) throw new ValidationError(parsed.error.issues.map((i) => i.message).join('; '));
    return this.availability.query(req.tenantId!, parsed.data);
  }
}
