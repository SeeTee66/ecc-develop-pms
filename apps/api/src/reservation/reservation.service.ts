import { Inject, Injectable, NotFoundException } from '@nestjs/common';

import { and, eq, gt, inArray, isNull, lt, sql } from 'drizzle-orm';
import * as schema from '../db/schema';
import type { ReservationRow } from '../db/schema';
import { TENANT_DB, TenantDb } from '../db/tenant-db';
import type {
  CancellationQuoteDto,
  CreateReservationRequest,
  ReservationDto,
  ReservationPaymentDto,
  ReservationPriceDto,
  UpdateReservationStateRequest
} from '@resmart/contracts';
import { assertTransitionReservation, cancellationPenalty, cancellationTerms } from '@resmart/domain';
import { loadRoomQuote } from '../pricing/quote';
import { PaymentsService } from '../payments/payments.service';
import { RestrictionsService } from '../restrictions/restrictions.service';

/** States that hold room inventory (spec §3.2): provisional blocks the room until confirmed or released. */
const INVENTORY_STATES = ['provisional', 'confirmed'] as const;
import { DomainError } from '../common/errors';
import { AuditService } from '../audit/audit.service';
import { GuestsService } from '../guests/guests.service';
import { OutboxService } from '../events/outbox.service';


function toPaymentDto(totalMinor: number | null, paidMinor: number, currency: string | null): ReservationPaymentDto | null {
  if (totalMinor === null || !currency) return null;
  const status = paidMinor <= 0 ? 'unpaid' : paidMinor >= totalMinor ? 'paid' : 'partially_paid';
  return {
    paid: { amount: paidMinor, currency },
    due: { amount: Math.max(totalMinor - paidMinor, 0), currency },
    status
  };
}

export function toReservationDto(
  row: ReservationRow,
  roomName: string,
  payment?: ReservationPaymentDto | null
): ReservationDto {
  return {
    id: row.id,
    roomId: row.roomId,
    roomName,
    guestName: row.guestName,
    guestId: row.guestId ?? null,
    portalToken: row.portalToken ?? null,
    checkIn: row.checkIn,
    checkOut: row.checkOut,
    state: row.state,
    price:
      row.totalMinor !== null && row.currency
        ? { total: { amount: row.totalMinor, currency: row.currency }, pricedAt: (row.pricedAt ?? row.createdAt).toISOString() }
        : null,
    payment: payment ?? null,
    cancellation:
      row.cancellationCode && row.cancellationDeadline && row.cancellationPenaltyMinor !== null && row.currency
        ? {
            code: row.cancellationCode,
            deadline: row.cancellationDeadline,
            penalty: { amount: row.cancellationPenaltyMinor, currency: row.currency }
          }
        : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString()
  };
}

@Injectable()
export class ReservationService {
  constructor(
    @Inject(TENANT_DB) private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly payments: PaymentsService,
    private readonly guests: GuestsService,
    private readonly restrictions: RestrictionsService
  ) {}

  /**
   * Create a reservation in `provisional` state (spec §3.2: the commercial object
   * starts provisional; confirmation is an explicit, audited step).
   *
   * Double-booking safety: the create runs in a transaction that first locks any
   * overlapping inventory-holding rows (FOR UPDATE), then re-checks and inserts.
   * The database exclusion constraint is the final backstop — even a bug in this
   * code cannot produce two overlapping sellable reservations on one room.
   */
  async create(tenantId: string, actorId: string | undefined, body: CreateReservationRequest): Promise<ReservationDto> {
    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      const [room] = await db.select().from(schema.rooms).where(eq(schema.rooms.id, body.roomId)).for('update');
      if (!room) throw new NotFoundException({ code: 'NOT_FOUND', message: `room ${body.roomId} not found` });

      // Lock overlapping inventory-holding rows so a concurrent create serializes behind us.
      const conflicts = await db
        .select({ id: schema.reservations.id })
        .from(schema.reservations)
        .where(
          and(
            eq(schema.reservations.roomId, body.roomId),
            inArray(schema.reservations.state, [...INVENTORY_STATES]),
            lt(schema.reservations.checkIn, body.checkOut),
            gt(schema.reservations.checkOut, body.checkIn)
          )
        )
        .for('update');

      if (conflicts.length > 0) {
        throw new DomainError('ROOM_UNAVAILABLE', `room is already booked for the requested dates (${conflicts.length} overlapping reservation(s))`);
      }

      const blocks = await db
        .select({ id: schema.roomDateBlocks.id })
        .from(schema.roomDateBlocks)
        .where(
          and(
            eq(schema.roomDateBlocks.roomId, body.roomId),
            isNull(schema.roomDateBlocks.releasedAt),
            sql`${schema.roomDateBlocks.dateFrom} < ${body.checkOut}`,
            sql`${schema.roomDateBlocks.dateTo} > ${body.checkIn}`
          )
        );
      if (blocks.length > 0) {
        throw new DomainError('ROOM_BLOCKED', 'room inventory is blocked for the requested dates (FR-03-03)');
      }

      const holds = await db
        .select({ id: schema.bookingHolds.id })
        .from(schema.bookingHolds)
        .where(
          and(
            eq(schema.bookingHolds.roomId, body.roomId),
            eq(schema.bookingHolds.state, 'active'),
            gt(schema.bookingHolds.expiresAt, new Date()),
            sql`${schema.bookingHolds.checkIn} < ${body.checkOut}`,
            sql`${schema.bookingHolds.checkOut} > ${body.checkIn}`
          )
        );
      if (holds.length > 0) {
        throw new DomainError('ROOM_HELD', 'room is held by a public booking in progress');
      }

      // Stay restrictions (FR-06-03): stop-sell, min/max stay, CTA/CTD and
      // advance rules are checked inside the same transaction that writes the
      // booking, so a rule set concurrently cannot be bypassed by a race.
      const businessDate = await this.restrictions.businessDate(tenantId);
      const restrictionViolations = await this.restrictions.evaluate(db, {
        roomId: body.roomId,
        checkIn: body.checkIn,
        checkOut: body.checkOut,
        businessDate,
        channel: 'direct'
      });
      if (restrictionViolations.length > 0) {
        throw new DomainError(
          'STAY_RESTRICTED',
          `stay blocked by restrictions: ${restrictionViolations.map((v) => v.message).join('; ')}`
        );
      }

      // Price snapshot (T1.2): the quote is computed once, in this transaction, and
      // stored night by night. Later rate changes cannot rewrite what was sold.
      const quote = await loadRoomQuote(db, body.roomId, body.checkIn, body.checkOut, { occupancy: body.occupancy ?? 1 });
      const pricedAt = new Date();
      const terms = cancellationTerms(body.checkIn, quote.nights[0]?.amountMinor ?? 0);
      const guestId = await this.guests.ensureFor(db, tenantId, body.guestEmail, body.guestName, 'reception');

      const [row] = await db
        .insert(schema.reservations)
        .values({
          tenantId,
          roomId: body.roomId,
          guestName: body.guestName,
          guestId,
          checkIn: body.checkIn,
          checkOut: body.checkOut,
          state: 'provisional',
          totalMinor: quote.totalMinor,
          subtotalMinor: quote.subtotalMinor,
          currency: quote.currency,
          pricedAt,
          cancellationCode: terms.code,
          cancellationDeadline: terms.deadline,
          cancellationPenaltyMinor: terms.penaltyMinor
        })
        .returning();

      if (!row) throw new DomainError('INTERNAL', 'reservation insert returned no row'); // unreachable: we just inserted it

      await db.insert(schema.reservationRateNights).values(
        quote.nights.map((night) => ({
          tenantId,
          reservationId: row.id,
          stayDate: night.date,
          amountMinor: night.amountMinor,
          currency: quote.currency,
          planId: night.planId
        }))
      );

      if (quote.adjustments.length > 0) {
        await db.insert(schema.reservationPriceAdjustments).values(
          quote.adjustments.map((line) => ({
            tenantId,
            reservationId: row.id,
            adjustmentId: line.adjustmentId,
            name: line.name,
            kind: line.kind,
            nights: line.nights,
            perNightMinor: line.perNightMinor,
            percent: line.percent,
            amountMinor: line.amountMinor,
            detail: line.detail
          }))
        );
      }

      await this.audit.log(db, tenantId, { entityType: 'reservation', entityId: row.id, action: 'reservation.created', actorId });
      await this.outbox.publish(db, tenantId, {
        eventType: 'reservation.created',
        aggregateId: row.id,
        payload: {
          roomId: row.roomId,
          checkIn: row.checkIn,
          checkOut: row.checkOut,
          state: row.state,
          totalMinor: quote.totalMinor,
          currency: quote.currency
        }
      });

      return toReservationDto(row, room.name, toPaymentDto(row.totalMinor, 0, row.currency));
    });
  }

  /**
   * Move a reservation through its state machine (spec §3.2):
   * provisional → confirmed | cancelled; confirmed → no_show | completed | cancelled.
   * Runs in a transaction with the row locked, so concurrent transitions serialize;
   * the outbox event and audit entry commit atomically with the state change.
   */
  async transition(tenantId: string, actorId: string | undefined, id: string, body: UpdateReservationStateRequest): Promise<ReservationDto> {
    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      const [row] = await db.select().from(schema.reservations).where(eq(schema.reservations.id, id)).for('update');
      if (!row) throw new NotFoundException({ code: 'NOT_FOUND', message: `reservation ${id} not found` });

      assertTransitionReservation(row.state, body.to); // DomainError → 409 INVALID_TRANSITION

      const [updated] = await db
        .update(schema.reservations)
        .set({ state: body.to, updatedAt: new Date() })
        .where(eq(schema.reservations.id, id))
        .returning();

      if (!updated) throw new DomainError('INTERNAL', 'reservation update returned no row'); // unreachable: row is locked

      await this.audit.log(db, tenantId, { entityType: 'reservation', entityId: id, action: `reservation.${body.to}`, reason: body.reason, actorId });
      await this.outbox.publish(db, tenantId, {
        eventType: `reservation.${body.to}`,
        aggregateId: id,
        payload: { roomId: updated.roomId, checkIn: updated.checkIn, checkOut: updated.checkOut, state: body.to }
      });

      const [room] = await db.select().from(schema.rooms).where(eq(schema.rooms.id, updated.roomId));
      return toReservationDto(updated, room?.name ?? '', await this.paymentFor(tenantId, row));
    });
  }

  async list(tenantId: string): Promise<ReservationDto[]> {
    return this.tenantDb.withTenant(tenantId, async (db) => {
      const rows = await db.select().from(schema.reservations).orderBy(schema.reservations.checkIn);
      const roomIds = [...new Set(rows.map((r) => r.roomId))];
      const rooms = roomIds.length ? await db.select().from(schema.rooms).where(inArray(schema.rooms.id, roomIds)) : [];
      const names = new Map(rooms.map((r) => [r.id, r.name]));
      const paid = await this.payments.paymentSummary(tenantId, rows.map((r) => r.id));
      return rows.map((r) =>
        toReservationDto(r, names.get(r.roomId) ?? '', toPaymentDto(r.totalMinor, paid.get(r.id)?.paidMinor ?? 0, r.currency))
      );
    });
  }

  /**
   * Cancellation quote (T2): what cancelling TODAY would cost, against the terms
   * snapshotted on the sale. Read-only — the money movement stays at the provider.
   */
  async cancellationQuote(tenantId: string, id: string): Promise<CancellationQuoteDto> {
    const reservation = await this.get(tenantId, id);
    if (!reservation.cancellation) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: `reservation ${id} has no cancellation terms` });
    }

    const tenant = await this.tenantDb.withAdmin(async (db) => {
      const [row] = await db.select().from(schema.tenants).where(eq(schema.tenants.id, tenantId));
      return row;
    });
    const today = tenant?.businessDate ?? new Date().toISOString().slice(0, 10);

    const penalty = cancellationPenalty(
      { code: reservation.cancellation.code, deadline: reservation.cancellation.deadline, penaltyMinor: reservation.cancellation.penalty.amount },
      today
    );

    return {
      reservationId: id,
      deadline: reservation.cancellation.deadline,
      penalty: { amount: penalty, currency: reservation.cancellation.penalty.currency },
      chargeable: penalty > 0,
      today
    };
  }

  private async paymentFor(tenantId: string, row: ReservationRow): Promise<ReservationPaymentDto | null> {
    const paid = await this.payments.paymentSummary(tenantId, [row.id]);
    return toPaymentDto(row.totalMinor, paid.get(row.id)?.paidMinor ?? 0, row.currency);
  }

  /** Immutable price snapshot, night by night (T1.2). */
  async price(tenantId: string, id: string): Promise<ReservationPriceDto> {
    return this.tenantDb.withTenant(tenantId, async (db) => {
      const [row] = await db.select().from(schema.reservations).where(eq(schema.reservations.id, id));
      if (!row) throw new NotFoundException({ code: 'NOT_FOUND', message: `reservation ${id} not found` });
      if (row.totalMinor === null || !row.currency) {
        throw new NotFoundException({ code: 'NOT_FOUND', message: `reservation ${id} has no price snapshot` });
      }

      const nights = await db
        .select()
        .from(schema.reservationRateNights)
        .where(eq(schema.reservationRateNights.reservationId, id))
        .orderBy(schema.reservationRateNights.stayDate);


      const adjustmentRows = await db
        .select()
        .from(schema.reservationPriceAdjustments)
        .where(eq(schema.reservationPriceAdjustments.reservationId, id))
        .orderBy(schema.reservationPriceAdjustments.createdAt);
      const subtotalMinor = row.subtotalMinor ?? nights.reduce((sum, n) => sum + n.amountMinor, 0);
      return {
        reservationId: row.id,
        roomId: row.roomId,
        checkIn: row.checkIn,
        checkOut: row.checkOut,
        subtotal: { amount: subtotalMinor, currency: row.currency },
        adjustments: adjustmentRows.map((line) => ({
          adjustmentId: line.adjustmentId ?? line.id,
          name: line.name,
          kind: line.kind,
          nights: line.nights,
          perNight: { amount: line.perNightMinor, currency: row.currency as string },
          percent: line.percent,
          amount: { amount: line.amountMinor, currency: row.currency as string },
          detail: line.detail
        })),
        total: { amount: row.totalMinor, currency: row.currency },
        pricedAt: row.pricedAt ? row.pricedAt.toISOString() : null,
        nights: nights.map((n) => ({
          date: n.stayDate,
          amount: { amount: n.amountMinor, currency: n.currency },
          planId: n.planId
        }))
      };
    });
  }

  async get(tenantId: string, id: string): Promise<ReservationDto> {
    return this.tenantDb.withTenant(tenantId, async (db) => {
      const [row] = await db.select().from(schema.reservations).where(eq(schema.reservations.id, id));
      if (!row) throw new NotFoundException({ code: 'NOT_FOUND', message: `reservation ${id} not found` });
      const [room] = await db.select().from(schema.rooms).where(eq(schema.rooms.id, row.roomId));
      return toReservationDto(row, room?.name ?? '', await this.paymentFor(tenantId, row));
    });
  }
}
