import { Controller, Get, Param, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Public } from '../auth/public.decorator';
import { IcalService } from './ical.service';

/**
 * Public .ics endpoint (T2.2b): OTAs subscribe to a URL and cannot send a JWT, so
 * the token in the path is the credential. It is unguessable (192 bits), scoped to
 * one room and revocable by deleting the feed.
 */
@Controller('public/ical')
export class PublicIcalController {
  constructor(private readonly ical: IcalService) {}

  @Get(':token')
  @Public()
  async calendar(@Param('token') token: string, @Res() res: Response): Promise<void> {
    const clean = token.replace(/\.ics$/i, '');
    const feed = await this.ical.publicCalendar(clean);
    if (!feed) {
      res.status(404).type('text/plain').send('calendar not found');
      return;
    }
    res
      .status(200)
      .type('text/calendar; charset=utf-8')
      .setHeader('content-disposition', `inline; filename="${feed.calendarName.replace(/[^\w.-]+/g, '_')}.ics"`)
      .setHeader('cache-control', 'no-store')
      .send(feed.body);
  }
}
