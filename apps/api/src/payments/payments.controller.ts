import { Controller, Headers, HttpCode, Post, Req } from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import type { Request } from 'express';
import { Public } from '../auth/public.decorator';
import { PaymentsService } from './payments.service';

/**
 * Provider callback (T2.3). Public by necessity, authenticated by the provider
 * signature computed over the RAW body — hence `rawBody: true` in the bootstrap.
 */
@Public()
@Controller('payments')
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Post('webhook')
  @HttpCode(200)
  async webhook(
    @Req() req: RawBodyRequest<Request>,
    @Headers('stripe-signature') signature: string | undefined
  ): Promise<{ received: true; applied: boolean; reason?: string }> {
    const raw = req.rawBody?.toString('utf8') ?? '';
    return this.payments.handleWebhook(raw, signature);
  }
}
