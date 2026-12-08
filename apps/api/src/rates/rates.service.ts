import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, eq, isNull, or } from 'drizzle-orm';
import * as schema from '../db/schema';
import type { RatePlanRow } from '../db/schema';
import { TENANT_DB, TenantDb } from '../db/tenant-db';
import type { CreateRatePlanRequest, RatePlanDto, RateQuoteDto } from '@resmart/contracts';
import { DomainError, assertRatePlan, quoteStay, type RatePlan } from '@resmart/domain';
import { AuditService } from '../audit/audit.service';

export function toRatePlanDto(row: RatePlanRow): RatePlanDto {
  return {
    id: row.id,
    roomId: row.roomId,
    name: row.name,
    amount: { amount: row.amountMinor, currency: row.currency },
    validFrom: row.validFrom,
    validTo: row.validTo,
    daysOfWeek: row.daysOfWeek ? row.daysOfWeek.map((d) => Number(d)) : null,
    priority: row.priority,
    minRate: row.minRateMinor ? { amount: row.minRateMinor, currency: row.currency } : null,
    maxRate: row.maxRateMinor ? { amount: row.maxRateMinor, currency: row.currency } : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString()
  };
}

/**
 * Rate plans and quotes (spec §4.06). The arithmetic lives in `@resmart/domain`;
 * this service only loads the plans and maps rows to the contract.
 */
@Injectable()
export class RatesService {
  constructor(
    @Inject(TENANT_DB) private readonly tenantDb: TenantDb,
    private readonly audit: AuditService
  ) {}

  async create(tenantId: string, actorId: string | undefined, body: CreateRatePlanRequest): Promise<RatePlanDto> {
    assertRatePlan({
      amountMinor: body.amount.amount,
      minRateMinor: body.minRate?.amount ?? null,
      maxRateMinor: body.maxRate?.amount ?? null,
      daysOfWeek: body.daysOfWeek ?? null,
      validFrom: body.validFrom,
      validTo: body.validTo
    });

    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      if (body.roomId) {
        const [room] = await db.select().from(schema.rooms).where(eq(schema.rooms.id, body.roomId));
        if (!room) throw new NotFoundException({ code: 'NOT_FOUND', message: `room ${body.roomId} not found` });
        if (room.baseRateCurrency !== body.amount.currency) {
          throw new DomainError('rate plan currency must match the room currency (single-currency launch)', 'CURRENCY_MISMATCH');
        }
      }

      const [row] = await db
        .insert(schema.ratePlans)
        .values({
          tenantId,
          roomId: body.roomId ?? null,
          name: body.name,
          amountMinor: body.amount.amount,
          currency: body.amount.currency,
          validFrom: body.validFrom,
          validTo: body.validTo,
          daysOfWeek: body.daysOfWeek ?? null,
          priority: body.priority ?? 0,
          minRateMinor: body.minRate?.amount ?? null,
          maxRateMinor: body.maxRate?.amount ?? null
        })
        .returning();

      if (!row) throw new DomainError('INTERNAL', 'rate plan insert returned no row');
      await this.audit.log(db, tenantId, { entityType: 'rate_plan', entityId: row.id, action: 'rate_plan.created', actorId });
      return toRatePlanDto(row);
    });
  }

  async list(tenantId: string, opts: { includeInactive?: boolean } = {}): Promise<RatePlanDto[]> {
    return this.tenantDb.withTenant(tenantId, async (db) => {
      const rows = await db
        .select()
        .from(schema.ratePlans)
        .where(opts.includeInactive ? undefined : isNull(schema.ratePlans.deactivatedAt))
        .orderBy(schema.ratePlans.priority, schema.ratePlans.validFrom);
      return rows.map(toRatePlanDto);
    });
  }

  /** Soft delete: the plan stops applying but its history stays compiled and auditable. */
  async deactivate(tenantId: string, actorId: string | undefined, id: string, reason: string): Promise<RatePlanDto> {
    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      const [existing] = await db
        .select()
        .from(schema.ratePlans)
        .where(and(eq(schema.ratePlans.id, id), isNull(schema.ratePlans.deactivatedAt)))
        .for('update');
      if (!existing) throw new NotFoundException({ code: 'NOT_FOUND', message: `active rate plan ${id} not found` });

      const [row] = await db
        .update(schema.ratePlans)
        .set({ deactivatedAt: new Date(), updatedAt: new Date() })
        .where(eq(schema.ratePlans.id, id))
        .returning();

      if (!row) throw new DomainError('INTERNAL', 'rate plan update returned no row');
      await this.audit.log(db, tenantId, {
        entityType: 'rate_plan',
        entityId: id,
        action: 'rate_plan.deactivated',
        reason,
        actorId
      });
      return toRatePlanDto(row);
    });
  }

  /**
   * Night-by-night quote for a room and a date range. Currency is single at
   * launch: a plan in another currency is a configuration conflict, not a
   * conversion to guess.
   */
  async quote(tenantId: string, roomId: string, checkIn: string, checkOut: string): Promise<RateQuoteDto> {
    return this.tenantDb.withTenant(tenantId, async (db) => {
      const [room] = await db.select().from(schema.rooms).where(eq(schema.rooms.id, roomId));
      if (!room) throw new NotFoundException({ code: 'NOT_FOUND', message: `room ${roomId} not found` });

      const rows = await db
        .select()
        .from(schema.ratePlans)
        .where(
          and(
            isNull(schema.ratePlans.deactivatedAt),
            or(isNull(schema.ratePlans.roomId), eq(schema.ratePlans.roomId, roomId))
          )
        );

      const plans: RatePlan[] = rows.map((row) => {
        if (row.currency !== room.baseRateCurrency) {
          throw new DomainError(
            `rate plan ${row.name} is in ${row.currency}, room is in ${room.baseRateCurrency}`,
            'CURRENCY_MISMATCH'
          );
        }
        return {
          id: row.id,
          roomId: row.roomId,
          amountMinor: row.amountMinor,
          priority: row.priority,
          daysOfWeek: row.daysOfWeek ? row.daysOfWeek.map((d) => Number(d)) : null,
          validFrom: row.validFrom,
          validTo: row.validTo,
          minRateMinor: row.minRateMinor,
          maxRateMinor: row.maxRateMinor
        };
      });

      const quote = quoteStay(plans, { roomId, checkIn, checkOut, baseRateMinor: room.baseRateMinor });

      return {
        roomId,
        checkIn,
        checkOut,
        nights: quote.nights.map((n) => ({
          date: n.date,
          amount: { amount: n.amountMinor, currency: room.baseRateCurrency },
          planId: n.planId
        })),
        total: { amount: quote.totalMinor, currency: room.baseRateCurrency }
      };
    });
  }
}
