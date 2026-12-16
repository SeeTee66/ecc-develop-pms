import { Body, Controller, Delete, Get, Param, Post, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { createGoogleFeedRequest, googlePricesQuery } from '@resmart/contracts';
import type { CreateGoogleFeedResponse, GoogleFeedDto } from '@resmart/contracts';
import { RequirePermission } from '../auth/roles.guard';
import { Public } from '../auth/public.decorator';
import { ValidationError } from '../common/errors';
import { GoogleFeedService } from './google-feed.service';

type AuthedRequest = Request & { tenantId?: string; userId?: string };

@Controller('google')
export class GoogleFeedController {
  constructor(private readonly feeds: GoogleFeedService) {}

  @Get('feeds')
  @RequirePermission('channels.read')
  async list(@Req() req: AuthedRequest): Promise<GoogleFeedDto[]> {
    return this.feeds.list(req.tenantId!);
  }

  @Post('feeds')
  @RequirePermission('channels.push')
  async create(@Req() req: AuthedRequest, @Body() raw: unknown): Promise<CreateGoogleFeedResponse> {
    const parsed = createGoogleFeedRequest.safeParse(raw);
    if (!parsed.success) throw new ValidationError(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
    return this.feeds.create(req.tenantId!, req.userId, parsed.data);
  }

  @Delete('feeds/:id')
  @RequirePermission('channels.push')
  async remove(@Req() req: AuthedRequest, @Param('id') id: string): Promise<{ removed: true }> {
    return this.feeds.remove(req.tenantId!, req.userId, id);
  }
}

/**
 * Pull endpoints (T2.2d). Google fetches these; the token in the path is the
 * credential and is scoped to one property. No session, no cookie.
 */
@Controller('public/google')
export class PublicGoogleController {
  constructor(private readonly feeds: GoogleFeedService) {}

  @Get(':token/prices.xml')
  @Public()
  async prices(@Param('token') token: string, @Query() query: unknown, @Res() res: Response): Promise<void> {
    const parsed = googlePricesQuery.safeParse(query);
    if (!parsed.success) {
      res.status(422).type('text/plain').send('checkin and nights are required (nights 1-30)');
      return;
    }
    const xml = await this.feeds.prices(token, parsed.data);
    if (!xml) {
      res.status(404).type('text/plain').send('feed not found');
      return;
    }
    res.status(200).type('application/xml; charset=utf-8').setHeader('cache-control', 'no-store').send(xml);
  }

  @Get(':token/metadata.xml')
  @Public()
  async metadata(@Param('token') token: string, @Res() res: Response): Promise<void> {
    const xml = await this.feeds.metadata(token);
    if (!xml) {
      res.status(404).type('text/plain').send('feed not found');
      return;
    }
    res.status(200).type('application/xml; charset=utf-8').setHeader('cache-control', 'no-store').send(xml);
  }
}
