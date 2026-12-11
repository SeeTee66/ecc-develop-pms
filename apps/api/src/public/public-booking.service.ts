import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import * as schema from '../db/schema';
import { TENANT_DB, TenantDb } from '../db/tenant-db';
import { DomainError, cancellationTerms, evaluateStayRestrictions, isSellable } from '@resmart/domain';
import type {
  BookingHoldDto,
  CreateHoldRequest,
  PublicAvailabilityDto,
  PublicBookingDto,
  PublicHotelDto
} from '@resmart/contracts';
import { loadRoomQuote } from '../pricing/quote';
import { AuditService } from '../audit/audit.service';
import { OutboxService } from '../events/outbox.service';
import { PaymentsService } from '../payments/payments.service';
import { EmailsService } from '../emails/emails.service';
import { GuestsService } from '../guests/guests.service';
import { RestrictionsService, toDomainRestriction } from '../restrictions/restrictions.service';

const HOLD_MINUTES = 24 * 60; // DEC-04 default; configurable per property later
const INVENTORY_STATES = ['provisional', 'confirmed'] as const;

/**
 * Public booking engine (T2.1, FR-09). Anonymous visitors resolve the property
 * by slug, see live availability, and can hold inventory for a bounded window.
 * A hold stores its quote; the booking that consumes it reuses that price, so a
 * rate change never rewrites what the guest saw. Bookings are idempotent by
 * (tenant, Idempotency-Key): a retried request returns the same reservation.
 */
@Injectable()
export class PublicBookingService {
  constructor(
    @Inject(TENANT_DB) private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly payments: PaymentsService,
    private readonly emails: EmailsService,
    private readonly guests: GuestsService,
    private readonly restrictions: RestrictionsService
  ) {}

  private async resolveTenant(slug: string): Promise<{ id: string; name: string; timezone: string; currency: string }> {
    return this.tenantDb.withAdmin(async (db) => {
      const [row] = await db.select().from(schema.tenants).where(eq(schema.tenants.slug, slug));
      if (!row) throw new NotFoundException({ code: 'NOT_FOUND', message: `no property with slug ${slug}` });
      return { id: row.id, name: row.name, timezone: row.timezone, currency: row.currency };
    });
  }

  async hotel(slug: string): Promise<PublicHotelDto> {
    const tenant = await this.resolveTenant(slug);
    return { slug, name: tenant.name, timezone: tenant.timezone, currency: tenant.currency };
  }

  async availability(slug: string, from: string, to: string): Promise<PublicAvailabilityDto> {
    const tenant = await this.resolveTenant(slug);

    return this.tenantDb.withTenant(tenant.id, async (db) => {
      const rooms = await db.select().from(schema.rooms).orderBy(schema.rooms.name);
      const now = new Date();

      const reservations = await db
        .select({ roomId: schema.reservations.roomId })
        .from(schema.reservations)
        .where(
          and(
            inArray(schema.reservations.state, [...INVENTORY_STATES]),
            sql`${schema.reservations.checkIn} < ${to}`,
            sql`${schema.reservations.checkOut} > ${from}`
          )
        );
      const booked = new Set(reservations.map((r) => r.roomId));

      const blocks = await db
        .select({ roomId: schema.roomDateBlocks.roomId })
        .from(schema.roomDateBlocks)
        .where(
          and(
            isNull(schema.roomDateBlocks.releasedAt),
            sql`${schema.roomDateBlocks.dateFrom} < ${to}`,
            sql`${schema.roomDateBlocks.dateTo} > ${from}`
          )
        );
      const blocked = new Set(blocks.map((b) => b.roomId));

      const holds = await db
        .select({ roomId: schema.bookingHolds.roomId })
        .from(schema.bookingHolds)
        .where(
          and(
            eq(schema.bookingHolds.state, 'active'),
            gt(schema.bookingHolds.expiresAt, now),
            sql`${schema.bookingHolds.checkIn} < ${to}`,
            sql`${schema.bookingHolds.checkOut} > ${from}`
          )
        );

      // Public-channel restrictions (FR-06-03): a channel-specific stop-sell or
      // an advance rule excludes the room with a verifiable reason.
      const restrictionRows = (await this.restrictions.rowsFor(db, from, to)).map(toDomainRestriction);
      const businessDate = await this.restrictions.businessDate(tenant.id);
      const restricted = (roomId: string): boolean =>
        evaluateStayRestrictions(restrictionRows, {
          roomId,
          checkIn: from,
          checkOut: to,
          businessDate,
          channel: 'booking_engine'
        }).length > 0;
      const held = new Set(holds.map((h) => h.roomId));

      const out = [];
      for (const room of rooms) {
        const technicalOk = isSellable(room.technicalState);
        const reason = !technicalOk
          ? ('out_of_service' as const)
          : booked.has(room.id)
            ? ('booked' as const)
            : blocked.has(room.id)
              ? ('blocked' as const)
              : held.has(room.id)
                ? ('held' as const)
                : restricted(room.id)
                  ? ("restricted" as const)
                  : null;

        if (reason) {
          out.push({ roomId: room.id, name: room.name, available: false, reason, total: null, nights: [] });
          continue;
        }

        const quote = await loadRoomQuote(db, room.id, from, to);
        out.push({
          roomId: room.id,
          name: room.name,
          available: true,
          reason: null,
          total: { amount: quote.totalMinor, currency: quote.currency },
          nights: quote.nights.map((n) => ({ date: n.date, amount: { amount: n.amountMinor, currency: quote.currency } }))
        });
      }

      return { from, to, rooms: out };
    });
  }

  async createHold(slug: string, body: CreateHoldRequest): Promise<BookingHoldDto> {
    const tenant = await this.resolveTenant(slug);

    return this.tenantDb.withTenantTx(tenant.id, async (db) => {
      const [room] = await db.select().from(schema.rooms).where(eq(schema.rooms.id, body.roomId)).for('update');
      if (!room) throw new NotFoundException({ code: 'NOT_FOUND', message: `room ${body.roomId} not found` });
      if (!isSellable(room.technicalState)) throw new DomainError('room is out of service', 'ROOM_UNAVAILABLE');

      await this.assertFree(db, tenant.id, body.roomId, body.checkIn, body.checkOut);

      // Stay restrictions for the public channel (FR-06-03): a channel-specific
      // stop-sell must not be bypassable through the booking engine.
      await this.assertRestrictionsFree(db, tenant.id, body.roomId, body.checkIn, body.checkOut);

      const quote = await loadRoomQuote(db, body.roomId, body.checkIn, body.checkOut, { occupancy: body.occupancy ?? 1 });
      const expiresAt = new Date(Date.now() + HOLD_MINUTES * 60 * 1000);

      const [hold] = await db
        .insert(schema.bookingHolds)
        .values({
          tenantId: tenant.id,
          roomId: body.roomId,
          checkIn: body.checkIn,
          checkOut: body.checkOut,
          token: crypto.randomUUID(),
          guestName: body.guestName,
          guestEmail: body.guestEmail.toLowerCase(),
          state: 'active',
          expiresAt,
          totalMinor: quote.totalMinor,
          subtotalMinor: quote.subtotalMinor,
          quoteAdjustments: quote.adjustments,
          currency: quote.currency,
          quoteNights: quote.nights
        })
        .returning();
      if (!hold) throw new DomainError('INTERNAL', 'hold insert returned no row');

      return {
        token: hold.token,
        roomId: hold.roomId,
        checkIn: hold.checkIn,
        checkOut: hold.checkOut,
        expiresAt: hold.expiresAt.toISOString(),
        state: hold.state,
        total: { amount: hold.totalMinor, currency: hold.currency }
      };
    });
  }

  async book(slug: string, idempotencyKey: string, body: { holdToken: string; guestName?: string; guestEmail?: string }): Promise<PublicBookingDto> {
    const tenant = await this.resolveTenant(slug);
    const created: { row: schema.ReservationRow | null } = { row: null };

    const result = await this.tenantDb.withTenantTx(tenant.id, async (db) => {
      // Idempotency first: a retry must not create a second reservation.
      const [existing] = await db
        .select()
        .from(schema.bookingIdempotency)
        .where(and(eq(schema.bookingIdempotency.tenantId, tenant.id), eq(schema.bookingIdempotency.idempotencyKey, idempotencyKey)));
      if (existing) {
        const [reservation] = await db
          .select()
          .from(schema.reservations)
          .where(eq(schema.reservations.id, existing.reservationId));
        if (reservation) {
          const replay: PublicBookingDto = {
            ...this.toBookingDto(reservation),
            deposit: null,
            cancellation:
              reservation.cancellationCode && reservation.cancellationDeadline && reservation.cancellationPenaltyMinor !== null
                ? {
                    code: reservation.cancellationCode,
                    deadline: reservation.cancellationDeadline,
                    penalty: { amount: reservation.cancellationPenaltyMinor, currency: reservation.currency ?? 'EUR' }
                  }
                : null
          };
          return replay;
        }
      }

      const [hold] = await db
        .select()
        .from(schema.bookingHolds)
        .where(and(eq(schema.bookingHolds.token, body.holdToken), eq(schema.bookingHolds.tenantId, tenant.id)))
        .for('update');
      if (!hold) throw new NotFoundException({ code: 'NOT_FOUND', message: 'hold not found for this property' });
      if (hold.state !== 'active') throw new DomainError(`hold is ${hold.state}`, 'HOLD_NOT_ACTIVE');
      if (hold.expiresAt.getTime() <= Date.now()) throw new DomainError('hold has expired', 'HOLD_EXPIRED');

      // The hold already excluded other holds; reservations may still have appeared.
      const conflicts = await db
        .select({ id: schema.reservations.id })
        .from(schema.reservations)
        .where(
          and(
            eq(schema.reservations.roomId, hold.roomId),
            inArray(schema.reservations.state, [...INVENTORY_STATES]),
            sql`${schema.reservations.checkIn} < ${hold.checkOut}`,
            sql`${schema.reservations.checkOut} > ${hold.checkIn}`
          )
        );

      await this.assertRestrictionsFree(db, tenant.id, hold.roomId, hold.checkIn, hold.checkOut);
      if (conflicts.length > 0) throw new DomainError('room is no longer available', 'ROOM_UNAVAILABLE');

      const pricedAt = new Date();
      const terms = cancellationTerms(hold.checkIn, hold.quoteNights[0]?.amountMinor ?? 0);
      const guestId = await this.guests.ensureFor(db, tenant.id, body.guestEmail ?? hold.guestEmail, hold.guestName, 'booking_engine');
      const [reservation] = await db
        .insert(schema.reservations)
        .values({
          tenantId: tenant.id,
          roomId: hold.roomId,
          guestName: body.guestName?.trim() || hold.guestName,
          guestId,
          checkIn: hold.checkIn,
          checkOut: hold.checkOut,
          state: 'provisional',
          subtotalMinor: hold.subtotalMinor,
          totalMinor: hold.totalMinor, // the price the guest was quoted
          currency: hold.currency,
          pricedAt,
          cancellationCode: terms.code,
          cancellationDeadline: terms.deadline,
          cancellationPenaltyMinor: terms.penaltyMinor
        })
        .returning();
      if (!reservation) throw new DomainError('INTERNAL', 'reservation insert returned no row');

      await db.insert(schema.reservationRateNights).values(
        hold.quoteNights.map((night) => ({

          tenantId: tenant.id,
          reservationId: reservation.id,
          stayDate: night.date,
          amountMinor: night.amountMinor,
          currency: hold.currency,
          planId: night.planId
        }))
      );

      if (hold.quoteAdjustments.length > 0) {
        await db.insert(schema.reservationPriceAdjustments).values(
          hold.quoteAdjustments.map((line) => ({
            tenantId: tenant.id,
            reservationId: reservation.id,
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

      await db
        .update(schema.bookingHolds)
        .set({ state: 'consumed', consumedAt: pricedAt, reservationId: reservation.id })
        .where(eq(schema.bookingHolds.id, hold.id));

      await db.insert(schema.bookingIdempotency).values({
        tenantId: tenant.id,
        idempotencyKey,
        reservationId: reservation.id
      });

      // Deposit (30%): the intent is created here, the confirmation happens on the
      // verified provider webhook — never on the guest's browser.
      const deposit = await this.payments.createDepositIntent(db, tenant.id, reservation);

      await this.audit.log(db, tenant.id, {
        entityType: 'reservation',
        entityId: reservation.id,
        action: 'reservation.created',
        reason: 'public booking engine',
        actorId: undefined
      });
      await this.outbox.publish(db, tenant.id, {
        eventType: 'reservation.created',
        aggregateId: reservation.id,
        payload: { roomId: reservation.roomId, checkIn: reservation.checkIn, checkOut: reservation.checkOut, state: 'provisional', source: 'public' }
      });

      const booking: PublicBookingDto = {
        ...this.toBookingDto(reservation),
        cancellation: {
          code: terms.code,
          deadline: terms.deadline,
          penalty: { amount: terms.penaltyMinor, currency: hold.currency }
        },
        deposit: deposit
          ? {
              paymentId: deposit.paymentId,
              amount: { amount: deposit.amountMinor, currency: reservation.currency ?? 'EUR' },
              balance: { amount: deposit.balanceMinor, currency: reservation.currency ?? 'EUR' },
              status: deposit.status,
              clientSecret: deposit.clientSecret
            }
          : null
      };
      created.row = reservation;
      return booking;
    });

    // Transactional email (DEC-03c): only for a newly created booking, never on a
    // replay of the same idempotency key. Sandbox logs it as 'recorded'.
    if (created.row && body.guestEmail) {
      await this.emails.sendBookingConfirmation(tenant.id, {
        to: body.guestEmail,
        guestName: created.row.guestName,
        checkIn: created.row.checkIn,
        checkOut: created.row.checkOut,
        cancellationDeadline: created.row.cancellationDeadline ?? null,
        depositMinor: result.deposit?.amount.amount ?? null,
        currency: created.row.currency ?? 'EUR'
      });
    }

    return result;
  }

  private toBookingDto(row: schema.ReservationRow): Omit<PublicBookingDto, 'deposit' | 'cancellation'> {
    return {
      reservationId: row.id,
      portalToken: row.portalToken,
      roomId: row.roomId,
      guestName: row.guestName,
      guestId: row.guestId ?? null,
      checkIn: row.checkIn,
      checkOut: row.checkOut,
      state: row.state,
      total: { amount: row.totalMinor ?? 0, currency: row.currency ?? 'EUR' }
    };
  }

  /** Public channel stay restrictions (FR-06-03) — the same rules as the front desk. */
  private async assertRestrictionsFree(
    db: Parameters<Parameters<TenantDb['withTenantTx']>[1]>[0],
    tenantId: string,
    roomId: string,
    checkIn: string,
    checkOut: string
  ): Promise<void> {
    const businessDate = await this.restrictions.businessDate(tenantId);
    const violations = await this.restrictions.evaluate(db, {
      roomId,
      checkIn,
      checkOut,
      businessDate,
      channel: 'booking_engine'
    });
    if (violations.length > 0) {
      throw new DomainError(
        `stay blocked by restrictions: ${violations.map((v) => v.message).join('; ')}`,
        'STAY_RESTRICTED'
      );
    }
  }

  private async assertFree(
    db: Parameters<Parameters<TenantDb['withTenantTx']>[1]>[0],
    tenantId: string,
    roomId: string,
    checkIn: string,
    checkOut: string
  ): Promise<void> {
    const reservations = await db
      .select({ id: schema.reservations.id })
      .from(schema.reservations)
      .where(
        and(
          eq(schema.reservations.roomId, roomId),
          inArray(schema.reservations.state, [...INVENTORY_STATES]),
          sql`${schema.reservations.checkIn} < ${checkOut}`,
          sql`${schema.reservations.checkOut} > ${checkIn}`
        )
      );
    if (reservations.length > 0) throw new DomainError('room is already booked for these dates', 'ROOM_UNAVAILABLE');

    const blocks = await db
      .select({ id: schema.roomDateBlocks.id })
      .from(schema.roomDateBlocks)
      .where(
        and(
          eq(schema.roomDateBlocks.roomId, roomId),
          isNull(schema.roomDateBlocks.releasedAt),
          sql`${schema.roomDateBlocks.dateFrom} < ${checkOut}`,
          sql`${schema.roomDateBlocks.dateTo} > ${checkIn}`
        )
      );
    if (blocks.length > 0) throw new DomainError('room inventory is blocked for these dates', 'ROOM_BLOCKED');

    const holds = await db
      .select({ id: schema.bookingHolds.id })
      .from(schema.bookingHolds)
      .where(
        and(
          eq(schema.bookingHolds.tenantId, tenantId),
          eq(schema.bookingHolds.roomId, roomId),
          eq(schema.bookingHolds.state, 'active'),
          gt(schema.bookingHolds.expiresAt, new Date()),
          sql`${schema.bookingHolds.checkIn} < ${checkOut}`,
          sql`${schema.bookingHolds.checkOut} > ${checkIn}`
        )
      );
    if (holds.length > 0) throw new DomainError('room is temporarily held by another guest', 'ROOM_HELD');
  }
}
