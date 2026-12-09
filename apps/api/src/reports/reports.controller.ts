import { Controller, Get, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { isoDate } from '@resmart/contracts';
import { RequirePermission } from '../auth/roles.guard';
import { ValidationError } from '../common/errors';
import { ReportsService } from './reports.service';

type AuthedRequest = Request & { tenantId?: string };

function window(raw: { from?: string; to?: string }): { from: string; to: string } {
  if (!raw.from || !isoDate.safeParse(raw.from).success) throw new ValidationError('from must be YYYY-MM-DD');
  if (!raw.to || !isoDate.safeParse(raw.to).success) throw new ValidationError('to must be YYYY-MM-DD');
  if (raw.to <= raw.from) throw new ValidationError('to must be after from');
  return { from: raw.from, to: raw.to };
}

/** Non-fiscal exports for the accountant (T2.5, DEC-06): movement CSV + cash summary PDF. */
@Controller('reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get('ledger.csv')
  @RequirePermission('reports.export')
  async ledger(@Req() req: AuthedRequest, @Res() res: Response, @Query() query: { from?: string; to?: string }): Promise<void> {
    const { from, to } = window(query);
    const { csv, count } = await this.reports.ledgerCsv(req.tenantId!, from, to);
    res.setHeader('content-type', 'text/csv; charset=utf-8');
    res.setHeader('content-disposition', `attachment; filename="movimenti_${from}_${to}.csv"`);
    res.setHeader('x-row-count', String(count));
    res.send(csv);
  }

  @Get('summary.pdf')
  @RequirePermission('reports.export')
  async summary(@Req() req: AuthedRequest, @Res() res: Response, @Query() query: { from?: string; to?: string }): Promise<void> {
    const { from, to } = window(query);
    const pdf = await this.reports.summaryPdf(req.tenantId!, from, to);
    res.setHeader('content-type', 'application/pdf');
    res.setHeader('content-disposition', `attachment; filename="riepilogo_cassa_${from}_${to}.pdf"`);
    res.send(pdf);
  }
}
