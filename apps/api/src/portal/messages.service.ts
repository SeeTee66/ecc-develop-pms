import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import { TENANT_DB, TenantDb } from '../db/tenant-db';
import { DomainError } from '@resmart/domain';
import type { EmailLogDto } from '../emails/emails.service';
import { EmailsService } from '../emails/emails.service';
import type { SendGuestMessageRequest } from '@resmart/contracts';

export interface ConversationDto {
  reservationId: string;
  guestName: string;
  guestEmail: string | null;
  checkIn: string;
  checkOut: string;
  portalToken: string | null;
  messages: EmailLogDto[];
}

/**
 * Guest messaging (T3.4). Messages exist only where the guest left an e-mail on
 * the booking: no invented address, no silent "sent" when the transport is a
 * sandbox — the stored status says 'recorded'.
 */
@Injectable()
export class MessagesService {
  constructor(
    @Inject(TENANT_DB) private readonly tenantDb: TenantDb,
    private readonly emails: EmailsService
  ) {}

  async conversation(tenantId: string, reservationId: string): Promise<ConversationDto> {
    return this.tenantDb.withTenant(tenantId, async (db) => {
      const [row] = await db
        .select({
          reservation: schema.reservations,
          guestEmail: schema.guests.email
        })
        .from(schema.reservations)
        .leftJoin(schema.guests, eq(schema.guests.id, schema.reservations.guestId))
        .where(eq(schema.reservations.id, reservationId));

      if (!row) throw new NotFoundException({ code: 'NOT_FOUND', message: `reservation ${reservationId} not found` });

      return {
        reservationId,
        guestName: row.reservation.guestName,
        guestEmail: row.guestEmail ?? null,
        checkIn: row.reservation.checkIn,
        checkOut: row.reservation.checkOut,
        portalToken: row.reservation.portalToken ?? null,
        messages: await this.emails.forReservation(tenantId, reservationId)
      };
    });
  }

  async send(
    tenantId: string,
    reservationId: string,
    body: SendGuestMessageRequest
  ): Promise<EmailLogDto> {
    const existing = await this.conversation(tenantId, reservationId);
    if (!existing.guestEmail) {
      throw new DomainError('reservation has no guest e-mail: add one before writing', 'NO_GUEST_EMAIL');
    }

    const subject = body.subject?.trim() || `Messaggio dalla struttura — ${existing.checkIn}`;
    return this.emails.sendGuestMessage(tenantId, reservationId, subject, body.body, existing.guestEmail);
  }

  async inbox(tenantId: string): Promise<ConversationDto[]> {
    return this.tenantDb.withTenant(tenantId, async (db) => {
      const rows = await db
        .select({ id: schema.reservations.id })
        .from(schema.reservations)
        .where(and(eq(schema.reservations.tenantId, tenantId)))
        .orderBy(schema.reservations.checkIn)
        .limit(50);
      const out: ConversationDto[] = [];
      for (const row of rows) out.push(await this.conversation(tenantId, row.id));
      return out.filter((c) => c.messages.length > 0 || c.guestEmail !== null).slice(0, 25);
    });
  }
}
