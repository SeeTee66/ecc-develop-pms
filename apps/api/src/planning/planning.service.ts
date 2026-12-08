import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, eq, inArray, isNull, lte, gte, sql } from 'drizzle-orm';
import * as schema from '../db/schema';
import { TENANT_DB, TenantDb } from '../db/tenant-db';
import { DomainError, isSellable, addIsoDays } from '@resmart/domain';
import type { CreateRoomBlockRequest, PlanningDto, ReleaseRoomBlockRequest, RoomBlockDto } from '@resmart/contracts';
import { AuditService } from '../audit/audit.service';

const MAX_PLANNING_DAYS = 62;

/** Inventory that removes a room from sale (spec §3.2). */
const INVENTORY_STATES = ['provisional', 'confirmed'] as const;

function toBlockDto(row: schema.RoomDateBlockRow): RoomBlockDto {
  return {
    id: row.id,
    roomId: row.roomId,
    from: row.dateFrom,
    to: row.dateTo,
    reason: row.reason,
    createdAt: row.createdAt.toISOString(),
    releasedAt: row.releasedAt ? row.releasedAt.toISOString() : null
  };
}

/**
 * Interactive planning (T1.3, FR-03): the rooms × dates grid and the blocks that
 * remove inventory from sale. Blocking a date range that already holds a
 * reservation is refused — the grid must never hide a sold night.
 */
@Injectable()
export class PlanningService {
  constructor(
    @Inject(TENANT_DB) private readonly tenantDb: TenantDb,
    private readonly audit: AuditService
  ) {}

  async grid(tenantId: string, from: string, to: string): Promise<PlanningDto> {
    const days: string[] = [];
    for (let d = from; d < to; d = addIsoDays(d, 1)) {
      days.push(d);
      if (days.length > MAX_PLANNING_DAYS) {
        throw new DomainError(`planning window is limited to ${MAX_PLANNING_DAYS} days`, 'PLANNING_WINDOW_TOO_LONG');
      }
    }

    return this.tenantDb.withTenant(tenantId, async (db) => {
      const rooms = await db.select().from(schema.rooms).orderBy(schema.rooms.name);

      const reservations = await db
        .select({
          id: schema.reservations.id,
          roomId: schema.reservations.roomId,
          checkIn: schema.reservations.checkIn,
          checkOut: schema.reservations.checkOut,
          guestName: schema.reservations.guestName
        })
        .from(schema.reservations)
        .where(
          and(
            inArray(schema.reservations.state, [...INVENTORY_STATES]),
            lte(schema.reservations.checkIn, to),
            gte(schema.reservations.checkOut, from)
          )
        );

      const blocks = await db
        .select()
        .from(schema.roomDateBlocks)
        .where(
          and(
            isNull(schema.roomDateBlocks.releasedAt),
            lte(schema.roomDateBlocks.dateFrom, to),
            gte(schema.roomDateBlocks.dateTo, from)
          )
        );

      return {
        from,
        to,
        days,
        rooms: rooms.map((room) => ({
          roomId: room.id,
          name: room.name,
          cells: days.map((day) => {
            const reservation = reservations.find((r) => r.roomId === room.id && r.checkIn <= day && r.checkOut > day);
            if (reservation) {
              return {
                date: day,
                status: 'booked' as const,
                reservationId: reservation.id,
                guestName: reservation.guestName,
                blockId: null
              };
            }
            const block = blocks.find((b) => b.roomId === room.id && b.dateFrom <= day && b.dateTo > day);
            if (block) {
              return { date: day, status: 'blocked' as const, reservationId: null, guestName: null, blockId: block.id };
            }
            if (!isSellable(room.technicalState)) {
              return { date: day, status: 'out_of_service' as const, reservationId: null, guestName: null, blockId: null };
            }
            return { date: day, status: 'free' as const, reservationId: null, guestName: null, blockId: null };
          })
        }))
      };
    });
  }

  async block(tenantId: string, actorId: string | undefined, body: CreateRoomBlockRequest): Promise<RoomBlockDto> {
    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      const [room] = await db.select().from(schema.rooms).where(eq(schema.rooms.id, body.roomId)).for('update');
      if (!room) throw new NotFoundException({ code: 'NOT_FOUND', message: `room ${body.roomId} not found` });

      const sold = await db
        .select({ id: schema.reservations.id })
        .from(schema.reservations)
        .where(
          and(
            eq(schema.reservations.roomId, body.roomId),
            inArray(schema.reservations.state, [...INVENTORY_STATES]),
            sql`${schema.reservations.checkIn} < ${body.to}`,
            sql`${schema.reservations.checkOut} > ${body.from}`
          )
        );
      if (sold.length > 0) {
        throw new DomainError('cannot block nights already sold: cancel the reservation first', 'BLOCK_CONFLICT');
      }

      const overlapping = await db
        .select({ id: schema.roomDateBlocks.id })
        .from(schema.roomDateBlocks)
        .where(
          and(
            eq(schema.roomDateBlocks.roomId, body.roomId),
            isNull(schema.roomDateBlocks.releasedAt),
            sql`${schema.roomDateBlocks.dateFrom} < ${body.to}`,
            sql`${schema.roomDateBlocks.dateTo} > ${body.from}`
          )
        );
      if (overlapping.length > 0) {
        throw new DomainError('an active block already covers these dates', 'BLOCK_OVERLAP');
      }

      const [row] = await db
        .insert(schema.roomDateBlocks)
        .values({
          tenantId,
          roomId: body.roomId,
          dateFrom: body.from,
          dateTo: body.to,
          reason: body.reason,
          createdBy: actorId ?? null
        })
        .returning();
      if (!row) throw new DomainError('INTERNAL', 'block insert returned no row');

      await this.audit.log(db, tenantId, {
        entityType: 'room_block',
        entityId: row.id,
        action: 'room_block.created',
        reason: body.reason,
        actorId
      });
      return toBlockDto(row);
    });
  }

  async release(tenantId: string, actorId: string | undefined, id: string, body: ReleaseRoomBlockRequest): Promise<RoomBlockDto> {
    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      const [existing] = await db
        .select()
        .from(schema.roomDateBlocks)
        .where(and(eq(schema.roomDateBlocks.id, id), isNull(schema.roomDateBlocks.releasedAt)))
        .for('update');
      if (!existing) throw new NotFoundException({ code: 'NOT_FOUND', message: `active block ${id} not found` });

      const [row] = await db
        .update(schema.roomDateBlocks)
        .set({ releasedAt: new Date(), releasedBy: actorId ?? null, releaseReason: body.reason })
        .where(eq(schema.roomDateBlocks.id, id))
        .returning();
      if (!row) throw new DomainError('INTERNAL', 'block update returned no row');

      await this.audit.log(db, tenantId, {
        entityType: 'room_block',
        entityId: id,
        action: 'room_block.released',
        reason: body.reason,
        actorId
      });
      return toBlockDto(row);
    });
  }

  async listBlocks(tenantId: string): Promise<RoomBlockDto[]> {
    return this.tenantDb.withTenant(tenantId, async (db) => {
      const rows = await db
        .select()
        .from(schema.roomDateBlocks)
        .where(isNull(schema.roomDateBlocks.releasedAt))
        .orderBy(schema.roomDateBlocks.dateFrom);
      return rows.map(toBlockDto);
    });
  }
}
