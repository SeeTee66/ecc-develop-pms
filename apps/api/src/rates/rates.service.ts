import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';
import * as schema from '../db/schema';
import type { RatePlanRow } from '../db/schema';
import { TENANT_DB, TenantDb } from '../db/tenant-db';
import type { CreateRatePlanRequest, RatePlanDto, RateQuoteDto } from '@resmart/contracts';
import { DomainError, assertRatePlan } from '@resmart/domain';
import { AuditService } from '../audit/audit.service';
import { loadRoomQuote } from '../pricing/quote';
import { RestrictionsService } from '../restrictions/restrictions.service';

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
    private readonly audit: AuditService,
    private readonly restrictions: RestrictionsService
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
   * Night-by-night quote for a room and a date range (spec §4.06).
   */
  async quote(tenantId: string, roomId: string, checkIn: string, checkOut: string): Promise<RateQuoteDto> {
    const businessDate = await this.restrictions.businessDate(tenantId);
    return this.tenantDb.withTenant(tenantId, async (db) => {
      const quote = await loadRoomQuote(db, roomId, checkIn, checkOut);
      // The quote and its restrictions come from the same snapshot, so a price
      // is never returned as "available" while a rule forbids the stay.
      const violations = await this.restrictions.evaluate(db, {
        roomId,
        checkIn,
        checkOut,
        businessDate,
        channel: 'direct'
      });

      return {
        roomId,
        checkIn,
        checkOut,
        nights: quote.nights.map((n) => ({
          date: n.date,
          amount: { amount: n.amountMinor, currency: quote.currency },
          planId: n.planId,
          source: n.source,
          calendarScope: n.calendarScope
        })),
        restrictions: {
          sellable: violations.length === 0,
          violations: violations.map((v) => ({ code: v.code, date: v.date, message: v.message }))
        },
        total: { amount: quote.totalMinor, currency: quote.currency }
      };
    });
  }
}
