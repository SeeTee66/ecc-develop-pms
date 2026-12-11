import { Body, Controller, Get, Param, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { aiDraftRequest } from '@resmart/contracts';
import type { AiSuggestionDto } from '@resmart/contracts';
import { RequirePermission } from '../auth/roles.guard';
import { ValidationError } from '../common/errors';
import { AiService } from './ai.service';

type AuthedRequest = Request & { tenantId?: string; userId?: string };

/**
 * `@RequirePermission('ai.use')` on writes is the guardrail: the output is text for a
 * human. There is no endpoint that applies a suggestion to a booking, price or folio.
 */
@Controller('ai')
export class AiController {
  constructor(private readonly ai: AiService) {}

  @Get('reservations/:id')
  @RequirePermission('ai.read')
  async list(@Req() req: AuthedRequest, @Param('id') id: string): Promise<AiSuggestionDto[]> {
    return this.ai.list(req.tenantId!, id);
  }

  @Post('reservations/:id/summary')
  @RequirePermission('ai.use')
  async summary(@Req() req: AuthedRequest, @Param('id') id: string): Promise<AiSuggestionDto> {
    return this.ai.summary(req.tenantId!, req.userId, id);
  }

  @Post('reservations/:id/draft')
  @RequirePermission('ai.use')
  async draft(@Req() req: AuthedRequest, @Param('id') id: string, @Body() raw: unknown): Promise<AiSuggestionDto> {
    const parsed = aiDraftRequest.safeParse(raw);
    if (!parsed.success) throw new ValidationError(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
    return this.ai.draft(req.tenantId!, req.userId, id, parsed.data);
  }
}
