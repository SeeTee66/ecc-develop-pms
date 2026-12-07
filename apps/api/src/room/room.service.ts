import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import type { RoomRow } from '../db/schema';
import { TENANT_DB, TenantDb } from '../db/tenant-db';
import type { CreateRoomRequest, RoomDto, UpdateRoomCleaningRequest, UpdateRoomTechnicalRequest } from '@resmart/contracts';
import { assertTransitionCleaning } from '@resmart/domain';
import { DomainError } from '../common/errors';
import { AuditService } from '../audit/audit.service';

export function toRoomDto(row: RoomRow): RoomDto {
  return {
    id: row.id,
    name: row.name,
    baseRate: { amount: row.baseRateMinor, currency: row.baseRateCurrency },
    cleaningState: row.cleaningState,
    technicalState: row.technicalState,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString()
  };
}

@Injectable()
export class RoomService {
  constructor(
    @Inject(TENANT_DB) private readonly tenantDb: TenantDb,
    private readonly audit: AuditService
  ) {}

  async create(tenantId: string, actorId: string | undefined, body: CreateRoomRequest): Promise<RoomDto> {
    return this.tenantDb.withTenant(tenantId, async (db) => {
      const [row] = await db
        .insert(schema.rooms)
        .values({
          tenantId,
          name: body.name,
          baseRateMinor: body.baseRate.amount,
          baseRateCurrency: body.baseRate.currency,
          cleaningState: body.cleaningState ?? 'dirty',
          technicalState: body.technicalState ?? 'available'
        })
        .returning();

      if (!row) throw new DomainError('INTERNAL', 'room insert returned no row'); // unreachable: we just inserted it
      await this.audit.log(db, tenantId, { entityType: 'room', entityId: row.id, action: 'room.created', actorId });
      return toRoomDto(row);
    });
  }

  async list(tenantId: string): Promise<RoomDto[]> {
    return this.tenantDb.withTenant(tenantId, async (db) => {
      const rows = await db.select().from(schema.rooms).orderBy(schema.rooms.name);
      return rows.map(toRoomDto);
    });
  }

  async get(tenantId: string, id: string): Promise<RoomDto> {
    return this.tenantDb.withTenant(tenantId, async (db) => {
      const [room] = await db.select().from(schema.rooms).where(and(eq(schema.rooms.tenantId, tenantId), eq(schema.rooms.id, id)));
      if (!room) throw new NotFoundException({ code: 'NOT_FOUND', message: `room ${id} not found` });
      return toRoomDto(room);
    });
  }

  async updateCleaning(tenantId: string, actorId: string | undefined, id: string, body: UpdateRoomCleaningRequest): Promise<RoomDto> {
    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      const [room] = await db.select().from(schema.rooms).where(and(eq(schema.rooms.tenantId, tenantId), eq(schema.rooms.id, id))).for('update');
      if (!room) throw new NotFoundException({ code: 'NOT_FOUND', message: `room ${id} not found` });

      assertTransitionCleaning(room.cleaningState, body.to); // DomainError → 409 ROOM_CLEANING_TRANSITION_FORBIDDEN
      const [updated] = await db
        .update(schema.rooms)
        .set({ cleaningState: body.to, updatedAt: new Date() })
        .where(eq(schema.rooms.id, id))
        .returning();

      if (!updated) throw new DomainError('INTERNAL', 'room update returned no row'); // unreachable: row is locked
      await this.audit.log(db, tenantId, { entityType: 'room', entityId: id, action: `room.cleaning.${body.to}`, reason: body.reason, actorId });
      return toRoomDto(updated);
    });
  }

  async updateTechnical(tenantId: string, actorId: string | undefined, id: string, body: UpdateRoomTechnicalRequest): Promise<RoomDto> {
    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      const [room] = await db.select().from(schema.rooms).where(and(eq(schema.rooms.tenantId, tenantId), eq(schema.rooms.id, id))).for('update');
      if (!room) throw new NotFoundException({ code: 'NOT_FOUND', message: `room ${id} not found` });

      // Technical axis is a free camera (spec §3.2): any state may be set, no transition machine.
      const [updated] = await db
        .update(schema.rooms)
        .set({ technicalState: body.to, updatedAt: new Date() })
        .where(eq(schema.rooms.id, id))
        .returning();

      if (!updated) throw new DomainError('INTERNAL', 'room update returned no row'); // unreachable: row is locked
      await this.audit.log(db, tenantId, { entityType: 'room', entityId: id, action: `room.technical.${body.to}`, reason: body.reason, actorId });
      return toRoomDto(updated);
    });
  }
}
