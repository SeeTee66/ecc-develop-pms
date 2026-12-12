import { Inject, Injectable } from '@nestjs/common';
import { desc, eq, sql } from 'drizzle-orm';
import * as schema from '../db/schema';
import { TENANT_DB, TenantDb } from '../db/tenant-db';
import { EMAIL_PROVIDER, type EmailProvider, type OutgoingEmail } from './email-provider';
import { ConnectorsService } from '../connectors/connectors.service';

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
  reservationId: string | null;
  body: string | null;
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
    @Inject(EMAIL_PROVIDER) private readonly provider: EmailProvider,
    private readonly connectors: ConnectorsService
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


  /**
   * Staff invitation (FR-25-02). The message carries the one-time acceptance
   * link and the role; the invitee chooses the password. Sandbox status stays
   * 'recorded' — it is never presented as delivered.
   */
  async sendStaffInvite(
    tenantId: string,
    vars: { to: string; name: string; roleLabel: string; acceptUrl: string; expiresOn: string }
  ): Promise<void> {
    const subject = 'Invito a RESMART PMS';
    const lines = [
      `Gentile ${vars.name},`,
      '',
      `sei stato invitato a gestire la struttura su RESMART PMS con il ruolo ${vars.roleLabel}.`,
      `Apri il link entro il ${vars.expiresOn} e scegli la tua password:`,
      vars.acceptUrl,
      '',
      'Il link è personale, vale una sola volta e non contiene la tua password.',
      'RESMART PMS'
    ];
    await this.deliver(tenantId, 'staff_invite', { to: vars.to, subject, text: lines.join('\n') });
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
        reservationId: row.reservationId ?? null,
        recipient: row.recipient,
        subject: row.subject,
        body: row.body ?? null,
        provider: row.provider,
        status: row.status,
        createdAt: row.createdAt.toISOString()
      }));
    });
  }

  /** Staff → guest message, stored against the reservation for the portal thread. */
  async sendGuestMessage(
    tenantId: string,
    reservationId: string,
    subject: string,
    body: string,
    to: string
  ): Promise<EmailLogDto> {
    if (!(await this.connectors.isEnabled(tenantId, 'resend_email'))) {
      return this.logSuppressed(tenantId, 'guest_message', { to, subject, text: body }, reservationId);
    }
    const result = await this.provider.send({ to, subject, text: body });
    return this.tenantDb.withTenant(tenantId, async (db) => {
      const [row] = await db
        .insert(schema.emailLog)
        .values({
          tenantId,
          kind: 'guest_message',
          reservationId,
          recipient: to,
          subject,
          body,
          provider: this.provider.name,
          status: result.status,
          providerRef: result.ref ?? null,
          error: result.error ?? null
        })
        .returning();
      return {
        id: row!.id,
        kind: row!.kind,
        reservationId: row!.reservationId ?? null,
        recipient: row!.recipient,
        subject: row!.subject,
        body: row!.body ?? null,
        provider: row!.provider,
        status: row!.status,
        createdAt: row!.createdAt.toISOString()
      };
    });
  }

  /** Thread for one reservation, oldest first (portal + inbox read the same rows). */
  async forReservation(tenantId: string, reservationId: string): Promise<EmailLogDto[]> {
    return this.tenantDb.withTenant(tenantId, async (db) => {
      const rows = await db
        .select()
        .from(schema.emailLog)
        .where(eq(schema.emailLog.reservationId, reservationId))
        .orderBy(schema.emailLog.createdAt);
      return rows.map((row) => ({
        id: row.id,
        kind: row.kind,
        reservationId: row.reservationId ?? null,
        recipient: row.recipient,
        subject: row.subject,
        body: row.body ?? null,
        provider: row.provider,
        status: row.status,
        createdAt: row.createdAt.toISOString()
      }));
    });
  }

  private async deliver(tenantId: string, kind: string, email: OutgoingEmail): Promise<void> {
    if (!(await this.connectors.isEnabled(tenantId, 'resend_email'))) {
      await this.logSuppressed(tenantId, kind, email, null);
      return;
    }
    const result = await this.provider.send(email);
    await this.tenantDb.withTenant(tenantId, async (db) => {
      await db.insert(schema.emailLog).values({
        tenantId,
        kind,
        recipient: email.to,
        subject: email.subject,
        body: email.text,
        provider: this.provider.name,
        status: result.status,
        providerRef: result.ref ?? null,
        error: result.error ?? null
      });
    });
  }

  /** The connector is paused: the attempt is recorded as 'suppressed', not sent. */
  private async logSuppressed(
    tenantId: string,
    kind: string,
    email: OutgoingEmail,
    reservationId: string | null
  ): Promise<EmailLogDto> {
    return this.tenantDb.withTenant(tenantId, async (db) => {
      const [row] = await db
        .insert(schema.emailLog)
        .values({
          tenantId,
          kind,
          reservationId,
          recipient: email.to,
          subject: email.subject,
          body: email.text,
          provider: this.provider.name,
          status: 'suppressed',
          error: 'connector paused by the property'
        })
        .returning();
      return {
        id: row!.id,
        kind: row!.kind,
        reservationId: row!.reservationId ?? null,
        body: row!.body ?? null,
        recipient: row!.recipient,
        subject: row!.subject,
        provider: row!.provider,
        status: row!.status,
        createdAt: row!.createdAt.toISOString()
      };
    });
  }
}
