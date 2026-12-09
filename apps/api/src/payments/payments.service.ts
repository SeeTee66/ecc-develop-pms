import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, eq, inArray } from 'drizzle-orm';
import * as schema from '../db/schema';
import type { PaymentRow } from '../db/schema';
import { TENANT_DB, TenantDb } from '../db/tenant-db';
import { DomainError, splitDeposit } from '@resmart/domain';
import { AuditService } from '../audit/audit.service';
import { OutboxService } from '../events/outbox.service';
import { PAYMENT_PROVIDER, type PaymentProvider } from './payment-provider';

export interface DepositResult {
  paymentId: string;
  amountMinor: number;
  balanceMinor: number;
  status: PaymentRow['status'];
  clientSecret: string | null;
}

/**
 * Payments (T2.3). The deposit is 30% of the sold price (DEC-04), charged online;
 * the balance is settled at the property. Confirmation only happens on a verified
 * provider event whose amount equals the intent: a mismatch is a failure, not a sale.
 */
@Injectable()
export class PaymentsService {
  constructor(
    @Inject(TENANT_DB) private readonly tenantDb: TenantDb,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService
  ) {}

  /** Creates the deposit intent inside an existing transaction (public booking). */
  async createDepositIntent(
    db: Parameters<Parameters<TenantDb['withTenantTx']>[1]>[0],
    tenantId: string,
    reservation: { id: string; totalMinor: number | null; currency: string | null }
  ): Promise<DepositResult | null> {
    if (reservation.totalMinor === null || !reservation.currency) return null;

    const split = splitDeposit(reservation.totalMinor);
    const intent = await this.provider.createIntent({
      amountMinor: split.depositMinor,
      currency: reservation.currency,
      reference: reservation.id,
      description: `Caparra 30% prenotazione ${reservation.id.slice(0, 8)}`
    });

    const [row] = await db
      .insert(schema.payments)
      .values({
        tenantId,
        reservationId: reservation.id,
        provider: this.provider.name,
        providerRef: intent.providerRef,
        kind: 'deposit',
        amountMinor: split.depositMinor,
        currency: reservation.currency,
        status: 'pending',
        clientSecret: intent.clientSecret
      })
      .returning();
    if (!row) throw new DomainError('INTERNAL', 'payment insert returned no row');

    return {
      paymentId: row.id,
      amountMinor: row.amountMinor,
      balanceMinor: split.balanceMinor,
      status: row.status,
      clientSecret: row.clientSecret
    };
  }

  async paymentSummary(tenantId: string, reservationIds: string[]): Promise<Map<string, { paidMinor: number; currency: string }>> {
    if (reservationIds.length === 0) return new Map();
    return this.tenantDb.withTenant(tenantId, async (db) => {
      const rows = await db
        .select()
        .from(schema.payments)
        .where(and(inArray(schema.payments.reservationId, reservationIds), eq(schema.payments.status, 'succeeded')));

      const out = new Map<string, { paidMinor: number; currency: string }>();
      for (const row of rows) {
        const current = out.get(row.reservationId);
        out.set(row.reservationId, {
          paidMinor: (current?.paidMinor ?? 0) + row.amountMinor,
          currency: row.currency
        });
      }
      return out;
    });
  }

  /** Provider webhook: verify signature, record the event once, apply the outcome. */
  async handleWebhook(rawBody: string, signature: string | undefined): Promise<{ received: true; applied: boolean; reason?: string }> {
    const event = this.provider.parseWebhook(rawBody, signature);
    if (!event) throw new BadRequestException({ code: 'INVALID_SIGNATURE', message: 'webhook signature verification failed' });

    // The webhook arrives without a tenant context: resolve the payment first.
    const payment = await this.tenantDb.withAdmin(async (db) => {
      const [row] = await db
        .select()
        .from(schema.payments)
        .where(and(eq(schema.payments.providerRef, event.providerRef), eq(schema.payments.provider, this.provider.name)));
      return row;
    });
    if (!payment) throw new NotFoundException({ code: 'NOT_FOUND', message: `unknown payment ${event.providerRef}` });

    return this.tenantDb.withTenantTx(payment.tenantId, async (db) => {
      const inserted = await db
        .insert(schema.paymentEvents)
        .values({ tenantId: payment.tenantId, provider: this.provider.name, eventId: event.eventId })
        .onConflictDoNothing()
        .returning();
      if (inserted.length === 0) return { received: true as const, applied: false, reason: 'duplicate event' };

      if (event.type === 'payment_intent.payment_failed' || event.type === 'payment_intent.canceled') {
        await db
          .update(schema.payments)
          .set({ status: 'failed' })
          .where(and(eq(schema.payments.id, payment.id), eq(schema.payments.status, 'pending')));
        await this.audit.log(db, payment.tenantId, {
          entityType: 'reservation',
          entityId: payment.reservationId,
          action: 'payment.failed',
          reason: event.type
        });
        return { received: true as const, applied: true };
      }

      if (event.type !== 'payment_intent.succeeded') {
        return { received: true as const, applied: false, reason: `ignored ${event.type}` };
      }

      if (event.amountMinor !== payment.amountMinor || event.currency !== payment.currency) {
        await this.audit.log(db, payment.tenantId, {
          entityType: 'reservation',
          entityId: payment.reservationId,
          action: 'payment.amount_mismatch',
          reason: `expected ${payment.amountMinor} ${payment.currency}, got ${event.amountMinor} ${event.currency}`
        });
        throw new DomainError('paid amount does not match the requested deposit', 'PAYMENT_AMOUNT_MISMATCH');
      }

      const [settled] = await db
        .update(schema.payments)
        .set({ status: 'succeeded', paidAt: new Date() })
        .where(and(eq(schema.payments.id, payment.id), eq(schema.payments.status, 'pending')))
        .returning();

      if (settled) {
        const [reservation] = await db
          .select()
          .from(schema.reservations)
          .where(eq(schema.reservations.id, payment.reservationId))
          .for('update');

        if (reservation && reservation.state === 'provisional') {
          await db
            .update(schema.reservations)
            .set({ state: 'confirmed', updatedAt: new Date() })
            .where(eq(schema.reservations.id, reservation.id));
          await this.audit.log(db, payment.tenantId, {
            entityType: 'reservation',
            entityId: reservation.id,
            action: 'reservation.confirmed',
            reason: 'deposit paid (30%)',
            actorId: undefined
          });
          await this.outbox.publish(db, payment.tenantId, {
            eventType: 'reservation.confirmed',
            aggregateId: reservation.id,
            payload: { roomId: reservation.roomId, depositPaid: payment.amountMinor, currency: payment.currency }
          });
        }
      }

      return { received: true as const, applied: Boolean(settled) };
    });
  }
}
