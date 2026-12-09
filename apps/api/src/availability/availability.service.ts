import { Inject, Injectable } from '@nestjs/common';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { and, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import * as schema from '../db/schema';
import { TENANT_DB, TenantDb } from '../db/tenant-db';
import { isSellable } from '@resmart/domain';
import type { AvailabilityDto } from '@resmart/contracts';

type Db = NodePgDatabase<typeof schema>;

/**
 * Range-based availability (spec §3.2): a room is sellable for [from, to) when
 * its technical axis is `operational` AND no inventory-holding reservation
 * (provisional or confirmed) overlaps the window. `no_show`/`cancelled`/
 * `completed` reservations release the room; a stay in progress does not block
 * future dates beyond its own check-out.
 */
@Injectable()
export class AvailabilityService {
  constructor(@Inject(TENANT_DB) private readonly tenantDb: TenantDb) {}

  async query(tenantId: string, q: { from: string; to: string; roomId?: string }): Promise<AvailabilityDto> {
    return this.tenantDb.withTenant(tenantId, async (db: Db) => {
      const rooms = await db.select().from(schema.rooms).where(q.roomId ? sql`${schema.rooms.id} = ${q.roomId}` : undefined);

      const blocking = await db
        .select({ roomId: schema.reservations.roomId })
        .from(schema.reservations)
        .where(
          and(
            inArray(schema.reservations.state, ['provisional', 'confirmed']),
            sql`${schema.reservations.checkIn} < ${q.to}`, // half-open overlap: [from, to)
            sql`${schema.reservations.checkOut} > ${q.from}`
          )
        );
      const blocked = new Set(blocking.map((r) => r.roomId));

      const blocks = await db
        .select({ roomId: schema.roomDateBlocks.roomId })
        .from(schema.roomDateBlocks)
        .where(
          and(
            isNull(schema.roomDateBlocks.releasedAt),
            sql`${schema.roomDateBlocks.dateFrom} < ${q.to}`,
            sql`${schema.roomDateBlocks.dateTo} > ${q.from}`
          )
        );
      const blockedDates = new Set(blocks.map((b) => b.roomId));

      const holds = await db
        .select({ roomId: schema.bookingHolds.roomId })
        .from(schema.bookingHolds)
        .where(
          and(
            eq(schema.bookingHolds.state, 'active'),
            gt(schema.bookingHolds.expiresAt, new Date()),
            sql`${schema.bookingHolds.checkIn} < ${q.to}`,
            sql`${schema.bookingHolds.checkOut} > ${q.from}`
          )
        );
      const heldRooms = new Set(holds.map((h) => h.roomId));

      return {
        from: q.from,
        to: q.to,
        rooms: rooms.map((room) => {
          const technicalOk = isSellable(room.technicalState);
          const booked = blocked.has(room.id);
          const manuallyBlocked = blockedDates.has(room.id);
          return {
            roomId: room.id,
            name: room.name,
            sellable: technicalOk && !booked && !manuallyBlocked && !heldRooms.has(room.id),
            reason: !technicalOk
              ? ('out_of_service' as const)
              : booked
                ? ('booked' as const)
                : manuallyBlocked
                  ? ('blocked' as const)
                  : heldRooms.has(room.id)
                    ? ('held' as const)
                    : null
          };
        })
      };
    });
  }
}