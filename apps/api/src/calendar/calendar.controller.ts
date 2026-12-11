import { Body, Controller, Get, HttpCode, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { calendarApplyRequest, calendarBatchRequest, isoDate } from '@resmart/contracts';
import type { CalendarApplyResultDto, CalendarPreviewDto, DateRateDto } from '@resmart/contracts';
import { RequirePermission } from '../auth/roles.guard';
import { ValidationError } from '../common/errors';
import { CalendarService } from './calendar.service';

type AuthedRequest = Request & { tenantId?: string; userId?: string };

function validationMessage(error: { issues: { path: (string | number)[]; message: string }[] }): string {
  return error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ');
}

/**
 * Calendar batch editing (FR-06-06). Preview is read-only and returns the
 * comparison plus a token; apply requires that token, so the write always
 * matches the comparison the operator saw.
 */
@Controller('calendar')
export class CalendarController {
  constructor(private readonly calendar: CalendarService) {}

  /** Explicit per-night prices at a scope (room or whole property). */
  @Get()
  @RequirePermission('calendar.read')
  async list(
    @Req() req: AuthedRequest,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('roomId') roomId?: string
  ): Promise<DateRateDto[]> {
    if (!from || !isoDate.safeParse(from).success) throw new ValidationError('from must be YYYY-MM-DD');
    if (!to || !isoDate.safeParse(to).success) throw new ValidationError('to must be YYYY-MM-DD');
    if (to < from) throw new ValidationError('to must not precede from');
    return this.calendar.list(req.tenantId!, { from, to, roomId: roomId || null });
  }

  @Post('preview')
  @HttpCode(200)
  @RequirePermission('calendar.manage')
  async preview(@Req() req: AuthedRequest, @Body() raw: unknown): Promise<CalendarPreviewDto> {
    const parsed = calendarBatchRequest.safeParse(raw);
    if (!parsed.success) throw new ValidationError(validationMessage(parsed.error));
    return this.calendar.preview(req.tenantId!, parsed.data);
  }

  @Post('apply')
  @HttpCode(200)
  @RequirePermission('calendar.manage')
  async apply(@Req() req: AuthedRequest, @Body() raw: unknown): Promise<CalendarApplyResultDto> {
    const parsed = calendarApplyRequest.safeParse(raw);
    if (!parsed.success) throw new ValidationError(validationMessage(parsed.error));
    return this.calendar.apply(req.tenantId!, req.userId, parsed.data);
  }
}
