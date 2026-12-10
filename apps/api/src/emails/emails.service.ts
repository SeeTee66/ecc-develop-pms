import { Inject, Injectable } from '@nestjs/common';
import { desc, sql } from 'drizzle-orm';
import * as schema from '../db/schema';
import { TENANT_DB, TenantDb } from '../db/tenant-db';
import { EMAIL_PROVIDER, type EmailProvider, type OutgoingEmail } from './email-provider';

export interface BookingConfirmationVars {
  to: string;
  guestName: string;
  checkIn: string;
  checkOut: string;
  cancellationDeadline: string | null;
  depositMinor: number | null;
  currency: string;
}

export interface EmailLogDto {
  id: string;
  kind: string;
  recipient: string;
  subject: string;
  provider: string;
  status: string;
  createdAt: string;
}

function euro(minor: number): string {
  return (minor / 100).toFixed(2);
}

/**
 * Transactional email (T2.7, DEC-03c). The template lives here in plain Italian;
 * the provider only transports it, and every attempt is logged with its real
 * status — 'recorded' in sandbox, never dressed up as 'sent'.
 */
@Injectable()
export class EmailsService {
  constructor(
    @Inject(TENANT_DB) private readonly tenantDb: TenantDb,
    @Inject(EMAIL_PROVIDER) private readonly provider: EmailProvider
  ) {}

  async sendBookingConfirmation(tenantId: string, vars: BookingConfirmationVars): Promise<void> {
    const subject = `Prenotazione confermata — ${vars.checkIn} / ${vars.checkOut}`;
    const lines = [
      `Gentile ${vars.guestName},`,
      '',
      'la sua prenotazione è registrata:',
      `Arrivo: ${vars.checkIn}`,
      `Partenza: ${vars.checkOut}`,
      vars.depositMinor !== null ? `Caparra versata: ${euro(vars.depositMinor)} ${vars.currency}` : '',
      vars.cancellationDeadline
        ? `Cancellazione gratuita fino al ${vars.cancellationDeadline}; dopo tale data è dovuta la prima notte.`
        : '',
      '',
      'La struttura la contatterà per i dettagli del soggiorno.',
      'RESMART PMS'
    ].filter((line) => line !== '');

    await this.deliver(tenantId, 'booking_confirmation', {
      to: vars.to,
      subject,
      text: lines.join('\n')
    });
  }

  async list(tenantId: string, limit = 20): Promise<EmailLogDto[]> {
    return this.tenantDb.withTenant(tenantId, async (db) => {
      const rows = await db
        .select()
        .from(schema.emailLog)
        .where(sql`true`)
        .orderBy(desc(schema.emailLog.createdAt))
        .limit(limit);
      return rows.map((row) => ({
        id: row.id,
        kind: row.kind,
        recipient: row.recipient,
        subject: row.subject,
        provider: row.provider,
        status: row.status,
        createdAt: row.createdAt.toISOString()
      }));
    });
  }

  private async deliver(tenantId: string, kind: string, email: OutgoingEmail): Promise<void> {
    const result = await this.provider.send(email);
    await this.tenantDb.withTenant(tenantId, async (db) => {
      await db.insert(schema.emailLog).values({
        tenantId,
        kind,
        recipient: email.to,
        subject: email.subject,
        provider: this.provider.name,
        status: result.status,
        providerRef: result.ref ?? null,
        error: result.error ?? null
      });
    });
  }
}
