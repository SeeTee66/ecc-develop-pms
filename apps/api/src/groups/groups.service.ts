import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import { and, asc, eq, gte, inArray, isNull, lte, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import * as schema from "../db/schema";
import { TENANT_DB, TenantDb } from "../db/tenant-db";
import { DomainError, addIsoDays } from "@resmart/domain";
import type {
  CreateGroupBlockRequest,
  GroupBlockDto,
  GroupPickupRequest,
  GroupPickupResultDto,
  GroupRoomingListRequest,
  ReleaseGroupBlockRequest
} from "@resmart/contracts";
import { AuditService } from "../audit/audit.service";
import { GuestsService } from "../guests/guests.service";
import { OutboxService } from "../events/outbox.service";
import { loadRoomQuote } from "../pricing/quote";

type Db = NodePgDatabase<typeof schema>;

const INVENTORY_STATES = ["provisional", "confirmed"] as const;
const MAX_GROUP_DAYS = 366;

function nightsBetween(from: string, to: string): number {
  let n = 0;
  for (let d = from; d < to; d = addIsoDays(d, 1)) n += 1;
  return n;
}

function pickupSummary(reservations: { checkIn: string; checkOut: string; state: string }[]): { reservations: number; roomNights: number } {
  const holding = reservations.filter((r) => r.state === "provisional" || r.state === "confirmed");
  return {
    reservations: holding.length,
    roomNights: holding.reduce((sum, r) => sum + nightsBetween(r.checkIn, r.checkOut), 0)
  };
}

/**
 * Group blocks / allotment (T3.7, FR-10-04, QA-03).
 *
 * The allocation is not a second inventory model: it is a set of room_date_blocks
 * rows tagged with group_block_id. Availability, planning, reservation creation
 * and channel pushes already treat those rows as "not for sale", so there is a
 * single counting path. A pickup shrinks (or splits) the tagged rows and creates
 * the reservation atomically: the night moves from block to booking, never both.
 */
@Injectable()
export class GroupsService {
  constructor(
    @Inject(TENANT_DB) private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly guests: GuestsService
  ) {}

  async list(tenantId: string): Promise<GroupBlockDto[]> {
    return this.tenantDb.withTenant(tenantId, async (db) => {
      const blocks = await db.select().from(schema.groupBlocks).orderBy(asc(schema.groupBlocks.checkIn));
      return Promise.all(blocks.map((block) => this.assemble(db, block)));
    });
  }

  async get(tenantId: string, id: string): Promise<GroupBlockDto> {
    return this.tenantDb.withTenant(tenantId, async (db) => this.assemble(db, await this.requireBlock(db, id)));
  }

  async create(tenantId: string, actorId: string | undefined, body: CreateGroupBlockRequest): Promise<GroupBlockDto> {
    if (body.rate && body.rate.currency !== body.currency) {
      throw new DomainError("contract rate currency must match the block currency", "CURRENCY_MISMATCH");
    }
    if (nightsBetween(body.checkIn, body.checkOut) > MAX_GROUP_DAYS) {
      throw new DomainError(`group block is limited to ${MAX_GROUP_DAYS} nights`, "GROUP_WINDOW_TOO_LONG");
    }
    const cutoffDate = body.cutoffDate ?? body.checkIn;

    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      const rooms = await db
        .select()
        .from(schema.rooms)
        .where(inArray(schema.rooms.id, body.roomIds))
        .for("update");
      if (rooms.length !== body.roomIds.length) {
        throw new NotFoundException({ code: "NOT_FOUND", message: "one or more rooms do not exist in this property" });
      }

      const sold = await db
        .select({ id: schema.reservations.id })
        .from(schema.reservations)
        .where(
          and(
            inArray(schema.reservations.roomId, body.roomIds),
            inArray(schema.reservations.state, [...INVENTORY_STATES]),
            sql`${schema.reservations.checkIn} < ${body.checkOut}`,
            sql`${schema.reservations.checkOut} > ${body.checkIn}`
          )
        );
      if (sold.length > 0) {
        throw new DomainError("cannot hold rooms that are already sold for these dates", "GROUP_ROOM_CONFLICT");
      }

      const applied = await db
        .select({ id: schema.roomDateBlocks.id })
        .from(schema.roomDateBlocks)
        .where(
          and(
            inArray(schema.roomDateBlocks.roomId, body.roomIds),
            isNull(schema.roomDateBlocks.releasedAt),
            sql`${schema.roomDateBlocks.dateFrom} < ${body.checkOut}`,
            sql`${schema.roomDateBlocks.dateTo} > ${body.checkIn}`
          )
        );
      if (applied.length > 0) {
        throw new DomainError("an active block already covers these dates", "GROUP_BLOCK_OVERLAP");
      }

      const holds = await db
        .select({ id: schema.bookingHolds.id })
        .from(schema.bookingHolds)
        .where(
          and(
            inArray(schema.bookingHolds.roomId, body.roomIds),
            eq(schema.bookingHolds.state, "active"),
            sql`${schema.bookingHolds.checkIn} < ${body.checkOut}`,
            sql`${schema.bookingHolds.checkOut} > ${body.checkIn}`
          )
        );
      if (holds.length > 0) {
        throw new DomainError("a room is held by a public booking in progress", "GROUP_ROOM_CONFLICT");
      }

      const [block] = await db
        .insert(schema.groupBlocks)
        .values({
          tenantId,
          name: body.name.trim(),
          companyName: body.companyName?.trim() || null,
          contactName: body.contactName?.trim() || null,
          checkIn: body.checkIn,
          checkOut: body.checkOut,
          cutoffDate,
          rateMinor: body.rate ? body.rate.amount : null,
          currency: body.currency,
          status: "open",
          notes: body.notes ?? null,
          createdBy: actorId ?? null
        })
        .returning();
      if (!block) throw new DomainError("INTERNAL", "group block insert returned no row");

      await db.insert(schema.roomDateBlocks).values(
        body.roomIds.map((roomId) => ({
          tenantId,
          roomId,
          dateFrom: body.checkIn,
          dateTo: body.checkOut,
          reason: `Gruppo: ${block.name}`,
          groupBlockId: block.id,
          createdBy: actorId ?? null
        }))
      );

      await this.audit.log(db, tenantId, {
        entityType: "group_block",
        entityId: block.id,
        action: "group_block.created",
        reason: `${block.name}: ${body.roomIds.length} rooms ${body.checkIn}..${body.checkOut}`,
        actorId
      });

      return this.assemble(db, block);
    });
  }

  /** Pick up part of the allocation: the room-night moves from block to reservation. */
  async pickup(tenantId: string, actorId: string | undefined, id: string, body: GroupPickupRequest): Promise<GroupPickupResultDto> {
    const today = await this.businessDate(tenantId);
    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      const block = await this.requireBlock(db, id, true);
      this.assertOpen(block, today);

      const reservation = await this.pickupWithin(db, tenantId, actorId, block, body);
      return { block: await this.assemble(db, block), reservations: [reservation] };
    });
  }

  /** Rooming list: one confirmed reservation per room, consuming its whole held segment. */
  async roomingList(tenantId: string, actorId: string | undefined, id: string, body: GroupRoomingListRequest): Promise<GroupPickupResultDto> {
    const duplicates = body.rows.length !== new Set(body.rows.map((r) => r.roomId)).size;
    if (duplicates) throw new DomainError("a rooming list cannot assign the same room twice", "GROUP_ROOM_DUPLICATE");

    const today = await this.businessDate(tenantId);
    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      const block = await this.requireBlock(db, id, true);
      this.assertOpen(block, today);

      const reservations = [];
      for (const row of body.rows) {
        const [segment] = await db
          .select()
          .from(schema.roomDateBlocks)
          .where(
            and(
              eq(schema.roomDateBlocks.groupBlockId, block.id),
              eq(schema.roomDateBlocks.roomId, row.roomId),
              isNull(schema.roomDateBlocks.releasedAt)
            )
          )
          .orderBy(asc(schema.roomDateBlocks.dateFrom))
          .limit(1);
        if (!segment) throw new DomainError(`room ${row.roomId} has no held nights in this block`, "GROUP_ROOM_NOT_IN_BLOCK");

        reservations.push(
          await this.pickupWithin(db, tenantId, actorId, block, {
            roomId: row.roomId,
            checkIn: segment.dateFrom,
            checkOut: segment.dateTo,
            guestName: row.guestName,
            guestEmail: row.guestEmail
          })
        );
      }
      return { block: await this.assemble(db, block), reservations };
    });
  }

  /** Release every night still held (residual release, cutoff reached, cancellation). */
  async release(tenantId: string, actorId: string | undefined, id: string, body: ReleaseGroupBlockRequest): Promise<GroupBlockDto> {
    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      const block = await this.requireBlock(db, id, true);
      if (block.status !== "open") throw new DomainError("group block is already released", "GROUP_BLOCK_RELEASED");

      await db
        .update(schema.roomDateBlocks)
        .set({ releasedAt: new Date(), releasedBy: actorId ?? null, releaseReason: body.reason })
        .where(and(eq(schema.roomDateBlocks.groupBlockId, block.id), isNull(schema.roomDateBlocks.releasedAt)));

      const [updated] = await db
        .update(schema.groupBlocks)
        .set({ status: "released", releasedAt: new Date(), releaseReason: body.reason })
        .where(eq(schema.groupBlocks.id, block.id))
        .returning();
      if (!updated) throw new DomainError("INTERNAL", "group block update returned no row");

      await this.audit.log(db, tenantId, {
        entityType: "group_block",
        entityId: block.id,
        action: "group_block.released",
        reason: body.reason,
        actorId
      });
      return this.assemble(db, updated);
    });
  }

  // ── internals ──────────────────────────────────────────────────────────────

  private async pickupWithin(
    db: Db,
    tenantId: string,
    actorId: string | undefined,
    block: schema.GroupBlockRow,
    body: GroupPickupRequest
  ) {
    if (body.checkIn < block.checkIn || body.checkOut > block.checkOut) {
      throw new DomainError("pickup must fall inside the block window", "GROUP_PICKUP_OUT_OF_RANGE");
    }

    const [room] = await db.select().from(schema.rooms).where(eq(schema.rooms.id, body.roomId)).for("update");
    if (!room) throw new NotFoundException({ code: "NOT_FOUND", message: `room ${body.roomId} not found` });

    const [segment] = await db
      .select()
      .from(schema.roomDateBlocks)
      .where(
        and(
          eq(schema.roomDateBlocks.groupBlockId, block.id),
          eq(schema.roomDateBlocks.roomId, body.roomId),
          isNull(schema.roomDateBlocks.releasedAt),
          lte(schema.roomDateBlocks.dateFrom, body.checkIn),
          gte(schema.roomDateBlocks.dateTo, body.checkOut)
        )
      )
      .for("update");
    if (!segment) throw new DomainError("the block holds no room-nights for this room and range", "GROUP_ROOM_NOT_IN_BLOCK");

    const conflicts = await db
      .select({ id: schema.reservations.id })
      .from(schema.reservations)
      .where(
        and(
          eq(schema.reservations.roomId, body.roomId),
          inArray(schema.reservations.state, [...INVENTORY_STATES]),
          sql`${schema.reservations.checkIn} < ${body.checkOut}`,
          sql`${schema.reservations.checkOut} > ${body.checkIn}`
        )
      )
      .for("update");
    if (conflicts.length > 0) {
      throw new DomainError("room-nights are already sold", "ROOM_UNAVAILABLE");
    }

    const quote =
      block.rateMinor !== null
        ? {
            currency: block.currency,
            totalMinor: block.rateMinor * nightsBetween(body.checkIn, body.checkOut),
            subtotalMinor: block.rateMinor * nightsBetween(body.checkIn, body.checkOut),
            adjustments: [],
            nights: Array.from({ length: nightsBetween(body.checkIn, body.checkOut) }, (_, i) => ({
              date: addIsoDays(body.checkIn, i),
              amountMinor: block.rateMinor as number,
              planId: null as string | null
            }))
          }
        : await loadRoomQuote(db, body.roomId, body.checkIn, body.checkOut);

    const guestId = await this.guests.ensureFor(db, tenantId, body.guestEmail, body.guestName, "reception");

    const [row] = await db
      .insert(schema.reservations)
      .values({
        tenantId,
        roomId: body.roomId,
        guestName: body.guestName,
        guestId,
        checkIn: body.checkIn,
        checkOut: body.checkOut,
        state: "confirmed", // a group contract is already confirmed when the room is picked up
        totalMinor: quote.totalMinor,
        subtotalMinor: quote.subtotalMinor,
        currency: quote.currency,
        pricedAt: new Date(),
        groupBlockId: block.id
      })
      .returning();
    if (!row) throw new DomainError("INTERNAL", "reservation insert returned no row");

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

    await this.consumeSegment(db, segment, body.checkIn, body.checkOut);

    await this.audit.log(db, tenantId, {
      entityType: "reservation",
      entityId: row.id,
      action: "group_block.pickup",
      reason: `${block.name} room ${room.name} ${body.checkIn}..${body.checkOut}`,
      actorId
    });
    await this.outbox.publish(db, tenantId, {
      eventType: "reservation.created",
      aggregateId: row.id,
      payload: {
        roomId: row.roomId,
        checkIn: row.checkIn,
        checkOut: row.checkOut,
        state: row.state,
        totalMinor: quote.totalMinor,
        currency: quote.currency,
        groupBlockId: block.id
      }
    });

    return { id: row.id, roomId: row.roomId, guestName: row.guestName, checkIn: row.checkIn, checkOut: row.checkOut };
  }

  /**
   * Remove [from, to) from a held segment. Exact match releases the row; a prefix
   * or suffix shrinks it; an interior pickup splits it in two, so the remaining
   * held nights stay visible in planning and availability.
   */
  private async consumeSegment(
    db: Db,
    segment: schema.RoomDateBlockRow,
    from: string,
    to: string
  ): Promise<void> {
    if (segment.dateFrom === from && segment.dateTo === to) {
      await db
        .update(schema.roomDateBlocks)
        .set({ releasedAt: new Date(), releaseReason: "pickup" })
        .where(eq(schema.roomDateBlocks.id, segment.id));
      return;
    }
    if (segment.dateFrom === from) {
      await db.update(schema.roomDateBlocks).set({ dateFrom: to }).where(eq(schema.roomDateBlocks.id, segment.id));
      return;
    }
    if (segment.dateTo === to) {
      await db.update(schema.roomDateBlocks).set({ dateTo: from }).where(eq(schema.roomDateBlocks.id, segment.id));
      return;
    }
    await db.update(schema.roomDateBlocks).set({ dateTo: from }).where(eq(schema.roomDateBlocks.id, segment.id));
    await db.insert(schema.roomDateBlocks).values({
      tenantId: segment.tenantId,
      roomId: segment.roomId,
      dateFrom: to,
      dateTo: segment.dateTo,
      reason: segment.reason,
      groupBlockId: segment.groupBlockId,
      createdBy: segment.createdBy
    });
  }

  private assertOpen(block: schema.GroupBlockRow, today: string): void {
    if (block.status !== "open") throw new DomainError("group block is released; nothing left to pick up", "GROUP_BLOCK_RELEASED");
    if (today > block.cutoffDate) {
      throw new DomainError("the group cutoff date has passed; release the residual instead", "GROUP_CUTOFF_PASSED");
    }
  }

  private async businessDate(tenantId: string): Promise<string> {
    const tenant = await this.tenantDb.withAdmin(async (db) => {
      const [row] = await db.select().from(schema.tenants).where(eq(schema.tenants.id, tenantId));
      return row;
    });
    return tenant?.businessDate ?? new Date().toISOString().slice(0, 10);
  }

  private async requireBlock(db: Db, id: string, lock = false): Promise<schema.GroupBlockRow> {
    const query = db.select().from(schema.groupBlocks).where(eq(schema.groupBlocks.id, id));
    const [row] = lock ? await query.for("update") : await query;
    if (!row) throw new NotFoundException({ code: "NOT_FOUND", message: `group block ${id} not found` });
    return row;
  }

  private async assemble(db: Db, block: schema.GroupBlockRow): Promise<GroupBlockDto> {
    const segments = await db
      .select()
      .from(schema.roomDateBlocks)
      .where(and(eq(schema.roomDateBlocks.groupBlockId, block.id), isNull(schema.roomDateBlocks.releasedAt)))
      .orderBy(asc(schema.roomDateBlocks.roomId), asc(schema.roomDateBlocks.dateFrom));

    const roomIds = [...new Set(segments.map((s) => s.roomId))];
    const rooms = roomIds.length ? await db.select().from(schema.rooms).where(inArray(schema.rooms.id, roomIds)) : [];
    const names = new Map(rooms.map((r) => [r.id, r.name]));

    const pickups = await db
      .select({ checkIn: schema.reservations.checkIn, checkOut: schema.reservations.checkOut, state: schema.reservations.state })
      .from(schema.reservations)
      .where(eq(schema.reservations.groupBlockId, block.id));

    return {
      id: block.id,
      name: block.name,
      companyName: block.companyName,
      contactName: block.contactName,
      checkIn: block.checkIn,
      checkOut: block.checkOut,
      cutoffDate: block.cutoffDate,
      rate: block.rateMinor !== null ? { amount: block.rateMinor, currency: block.currency } : null,
      currency: block.currency,
      status: block.status,
      notes: block.notes,
      roomNights: segments.reduce((sum, s) => sum + nightsBetween(s.dateFrom, s.dateTo), 0),
      pickup: pickupSummary(pickups),
      rooms: segments.map((s) => ({
        roomId: s.roomId,
        roomName: names.get(s.roomId) ?? "",
        from: s.dateFrom,
        to: s.dateTo
      })),
      createdAt: block.createdAt.toISOString(),
      releasedAt: block.releasedAt ? block.releasedAt.toISOString() : null,
      releaseReason: block.releaseReason
    };
  }
}
