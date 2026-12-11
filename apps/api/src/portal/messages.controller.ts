import { Body, Controller, Get, Param, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { sendGuestMessageRequest } from '@resmart/contracts';
import type { GuestMessageDto } from '@resmart/contracts';
import { RequirePermission } from '../auth/roles.guard';
import { ValidationError } from '../common/errors';
import { MessagesService, type ConversationDto } from './messages.service';

type AuthedRequest = Request & { tenantId?: string };

/** Reception inbox (T3.4): conversations per reservation and staff-to-guest messages. */
@Controller('messages')
export class MessagesController {
  constructor(private readonly messages: MessagesService) {}

  @Get()
  @RequirePermission('messages.read')
  async inbox(@Req() req: AuthedRequest): Promise<ConversationDto[]> {
    return this.messages.inbox(req.tenantId!);
  }

  @Get('reservations/:id')
  @RequirePermission('messages.read')
  async conversation(@Req() req: AuthedRequest, @Param('id') id: string): Promise<ConversationDto> {
    return this.messages.conversation(req.tenantId!, id);
  }

  @Post('reservations/:id')
  @RequirePermission('messages.send')
  async send(@Req() req: AuthedRequest, @Param('id') id: string, @Body() raw: unknown): Promise<GuestMessageDto> {
    const parsed = sendGuestMessageRequest.safeParse(raw);
    if (!parsed.success) throw new ValidationError(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
    const sent = await this.messages.send(req.tenantId!, id, parsed.data);
    return {
      id: sent.id,
      reservationId: sent.reservationId,
      subject: sent.subject,
      status: sent.status as GuestMessageDto['status'],
      createdAt: sent.createdAt
    };
  }
}
