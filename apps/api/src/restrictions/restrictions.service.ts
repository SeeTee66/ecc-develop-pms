import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { and, eq, gte, isNull, lte } from 'drizzle-orm';
import * as schema from '../db/schema';
import type { DateRestrictionRow } from '../db/schema';
import { TENANT_DB, TenantDb } from '../db/tenant-db';
import type {
  DateRestrictionCheckDto,
  DateRestrictionDto,
  RestrictionChannel,
  RestrictionViolationDto,
  UpsertDateRestrictionRequest
} from '@resmart/contracts';
import {
  assertDateRestriction,
  evaluateStayRestrictions,
  type DateRestriction,
  type RestrictionViolation
} from '@resmart/domain';
import { AuditService } from '../audit/audit.service';

type Db = NodePgDatabase<typeof schema>;

export function toDateRestrictionDto(row: DateRestrictionRow): DateRestrictionDto {
  return {
    id: row.id,
    stayDate: row.stayDate,
    roomId: row.roomId,
    channel: row.channel,
    stopSell: row.stopSell,
    minStay: row.minStay,
    maxStay: row.maxStay,
    closedToArrival: row.closedToArrival,
    closedToDeparture: row.closedToDeparture,
    minAdvanceDays: row.minAdvanceDays,
    maxAdvanceDays: row.maxAdvanceDays,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString()
  };
}

/** Row → domain shape (the evaluation itself is pure code in @resmart/domain). */
export function toDomainRestriction(row: DateRestrictionRow): DateRestriction {
  return {
    stayDate: row.stayDate,
    roomId: row.roomId,
    channel: row.channel,
    stopSell: row.stopSell,
    minStay: row.minStay,
    maxStay: row.maxStay,
    closedToArrival: row.closedToArrival,
    closedToDeparture: row.closedToDeparture,
    minAdvanceDays: row.minAdvanceDays,
    maxAdvanceDays: row.maxAdvanceDays
  };
}

/**
 * Stay restrictions (FR-06-03/05). Configuration, not a ledger: rows are
 * edited in place and every write is audited. Evaluation is pure domain code,
 * so the front desk, the public booking engine and the availability grid all
 * obey the same rules.
 */
@Injectable()
export class RestrictionsService {
  constructor(
    @Inject(TENANT_DB) private readonly tenantDb: TenantDb,
    private readonly audit: AuditService
  ) {}

  /** Property business date (DEC-05) — `tenants` is not readable by the app role. */
  async businessDate(tenantId: string): Promise<string> {
    return this.tenantDb.withAdmin(async (db) => {
      const [tenant] = await db
        .select({ businessDate: schema.tenants.businessDate })
        .from(schema.tenants)
        .where(eq(schema.tenants.id, tenantId));
      return tenant?.businessDate ?? new Date().toISOString().slice(0, 10);
    });
  }

  /**
   * Rows that can govern [checkIn, checkOut]: the check-out date is included
   * because a closed-to-departure rule lives on the departure date.
   */
  async rowsFor(db: Db, from: string, to: string): Promise<DateRestrictionRow[]> {
    return db
      .select()
      .from(schema.dateRestrictions)
      .where(and(gte(schema.dateRestrictions.stayDate, from), lte(schema.dateRestrictions.stayDate, to)))
      .orderBy(schema.dateRestrictions.stayDate);
  }

  async list(tenantId: string, q: { from: string; to: string; roomId?: string }): Promise<DateRestrictionDto[]> {
    return this.tenantDb.withTenant(tenantId, async (db) => {
      const rows = await this.rowsFor(db, q.from, q.to);
      return rows
        .filter((row) => !q.roomId || row.roomId === null || row.roomId === q.roomId)
        .sort((a, b) => a.stayDate.localeCompare(b.stayDate) || a.channel.localeCompare(b.channel))
        .map(toDateRestrictionDto);
    });
  }

  async upsert(tenantId: string, actorId: string | undefined, body: UpsertDateRestrictionRequest): Promise<DateRestrictionDto> {
    const channel: RestrictionChannel = body.channel ?? 'all';
    const values = {
      roomId: body.roomId ?? null,
      channel,
      stopSell: body.stopSell ?? false,
      minStay: body.minStay ?? null,
      maxStay: body.maxStay ?? null,
      closedToArrival: body.closedToArrival ?? false,
      closedToDeparture: body.closedToDeparture ?? false,
      minAdvanceDays: body.minAdvanceDays ?? null,
      maxAdvanceDays: body.maxAdvanceDays ?? null
    };
    assertDateRestriction(values);

    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      if (values.roomId) {
        const [room] = await db.select({ id: schema.rooms.id }).from(schema.rooms).where(eq(schema.rooms.id, values.roomId));
        if (!room) throw new NotFoundException({ code: 'NOT_FOUND', message: `room ${values.roomId} not found` });
      }

      const [existing] = await db
        .select()
        .from(schema.dateRestrictions)
        .where(
          and(
            eq(schema.dateRestrictions.stayDate, body.stayDate),
            eq(schema.dateRestrictions.channel, channel),
            values.roomId ? eq(schema.dateRestrictions.roomId, values.roomId) : isNull(schema.dateRestrictions.roomId)
          )
        )
        .for('update');

      const row = existing
        ? (
            await db
              .update(schema.dateRestrictions)
              .set({ ...values, updatedAt: new Date() })
              .where(eq(schema.dateRestrictions.id, existing.id))
              .returning()
          )[0]
        : (
            await db
              .insert(schema.dateRestrictions)
              .values({ tenantId, stayDate: body.stayDate, createdBy: actorId ?? null, ...values })
              .returning()
          )[0];

      if (!row) throw new NotFoundException({ code: 'INTERNAL', message: 'restriction write returned no row' });
      await this.audit.log(db, tenantId, {
        entityType: 'date_restriction',
        entityId: row.id,
        action: existing ? 'date_restriction.updated' : 'date_restriction.created',
        actorId
      });
      return toDateRestrictionDto(row);
    });
  }

  async remove(
    tenantId: string,
    actorId: string | undefined,
    id: string,
    reason: string
  ): Promise<{ id: string; removed: true }> {
    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      const [existing] = await db
        .select()
        .from(schema.dateRestrictions)
        .where(eq(schema.dateRestrictions.id, id))
        .for('update');
      if (!existing) throw new NotFoundException({ code: 'NOT_FOUND', message: `restriction ${id} not found` });

      await db.delete(schema.dateRestrictions).where(eq(schema.dateRestrictions.id, id));
      await this.audit.log(db, tenantId, {
        entityType: 'date_restriction',
        entityId: id,
        action: 'date_restriction.removed',
        reason,
        actorId
      });
      return { id, removed: true as const };
    });
  }

  /**
   * Runs on the caller's db handle/transaction so a booking is refused in the
   * same snapshot it would be written to.
   */
  async evaluate(
    db: Db,
    input: { roomId: string; checkIn: string; checkOut: string; businessDate: string; channel: RestrictionChannel }
  ): Promise<RestrictionViolation[]> {
    const rows = await this.rowsFor(db, input.checkIn, input.checkOut);
    return evaluateStayRestrictions(rows.map(toDomainRestriction), input);
  }

  async check(
    tenantId: string,
    input: { roomId: string; checkIn: string; checkOut: string; channel: RestrictionChannel }
  ): Promise<DateRestrictionCheckDto> {
    const businessDate = await this.businessDate(tenantId);
    const violations = await this.tenantDb.withTenant(tenantId, (db) =>
      this.evaluate(db, { ...input, businessDate })
    );
    return {
      roomId: input.roomId,
      checkIn: input.checkIn,
      checkOut: input.checkOut,
      channel: input.channel,
      sellable: violations.length === 0,
      violations: violations.map((v): RestrictionViolationDto => ({ code: v.code, date: v.date, message: v.message }))
    };
  }
}
