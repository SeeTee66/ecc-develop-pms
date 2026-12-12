import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';
import * as schema from '../db/schema';
import type { RatePlanRow } from '../db/schema';
import { TENANT_DB, TenantDb } from '../db/tenant-db';
import type { CreateRateAdjustmentRequest, CreateRatePlanRequest, RateAdjustmentDto, RatePlanDto, RateQuoteDto } from '@resmart/contracts';
import { DomainError, assertRateAdjustment, assertRatePlan } from '@resmart/domain';
import { AuditService } from '../audit/audit.service';
import { loadRoomQuote } from '../pricing/quote';
import { RestrictionsService } from '../restrictions/restrictions.service';

export function toRatePlanDto(row: RatePlanRow): RatePlanDto {
  return {
    id: row.id,
    roomId: row.roomId,
    name: row.name,
    amount: row.amountMinor !== null ? { amount: row.amountMinor, currency: row.currency } : null,
    derivation:
      row.basePlanId !== null && row.derivationKind !== null && row.derivationValue !== null
        ? { basePlanId: row.basePlanId, kind: row.derivationKind, value: row.derivationValue, rounding: row.rounding }
        : null,
    rounding: row.rounding,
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

export function toRateAdjustmentDto(row: schema.RateAdjustmentRow, currency = 'EUR'): RateAdjustmentDto {
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    roomId: row.roomId,
    validFrom: row.validFrom,
    validTo: row.validTo,
    daysOfWeek: row.daysOfWeek ? row.daysOfWeek.map((d) => Number(d)) : null,
    minNights: row.minNights,
    percent: row.percent,
    amount: row.amountMinor !== null ? { amount: row.amountMinor, currency } : null,
    includedOccupancy: row.includedOccupancy,
    extraPerson: row.extraPersonMinor !== null ? { amount: row.extraPersonMinor, currency } : null,
    maxOccupancy: row.maxOccupancy,
    priority: row.priority,
    createdAt: row.createdAt.toISOString()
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
      amountMinor: body.amount?.amount ?? null,
      basePlanId: body.derivation?.basePlanId ?? null,
      derivationKind: body.derivation?.kind ?? null,
      derivationValue: body.derivation?.value ?? null,
      rounding: body.derivation?.rounding ?? 'none',
      minRateMinor: body.minRate?.amount ?? null,
      maxRateMinor: body.maxRate?.amount ?? null,
      daysOfWeek: body.daysOfWeek ?? null,
      validFrom: body.validFrom,
      validTo: body.validTo
    });

    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      let currency = body.amount?.currency ?? 'EUR';
      if (body.derivation) {
        const [base] = await db
          .select()
          .from(schema.ratePlans)
          .where(and(eq(schema.ratePlans.id, body.derivation.basePlanId), isNull(schema.ratePlans.deactivatedAt)));
        if (!base) {
          throw new NotFoundException({ code: 'NOT_FOUND', message: 'base rate plan ' + body.derivation.basePlanId + ' not found' });
        }
        currency = base.currency;
      }
      if (body.roomId) {
        const [room] = await db.select().from(schema.rooms).where(eq(schema.rooms.id, body.roomId));
        if (!room) throw new NotFoundException({ code: 'NOT_FOUND', message: `room ${body.roomId} not found` });
        if (room.baseRateCurrency !== currency) {
          throw new DomainError('rate plan currency must match the room currency (single-currency launch)', 'CURRENCY_MISMATCH');
        }
      }

      const [row] = await db
        .insert(schema.ratePlans)
        .values({
          tenantId,
          roomId: body.roomId ?? null,
          name: body.name,
          amountMinor: body.amount?.amount ?? null,
          basePlanId: body.derivation?.basePlanId ?? null,
          derivationKind: body.derivation?.kind ?? null,
          derivationValue: body.derivation?.value ?? null,
          rounding: body.derivation?.rounding ?? 'none',
          currency,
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

      const dependents = await db
        .select({ id: schema.ratePlans.id })
        .from(schema.ratePlans)
        .where(and(eq(schema.ratePlans.basePlanId, id), isNull(schema.ratePlans.deactivatedAt)));
      if (dependents.length > 0) {
        throw new DomainError('rate plan is the base of ' + dependents.length + ' active derived plan(s)', 'RATE_PLAN_IN_USE');
      }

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
  async quote(tenantId: string, roomId: string, checkIn: string, checkOut: string, occupancy = 1): Promise<RateQuoteDto> {
    const businessDate = await this.restrictions.businessDate(tenantId);
    return this.tenantDb.withTenant(tenantId, async (db) => {
      const quote = await loadRoomQuote(db, roomId, checkIn, checkOut, { occupancy });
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
        subtotal: { amount: quote.subtotalMinor, currency: quote.currency },
        adjustments: quote.adjustments.map((line) => ({
          adjustmentId: line.adjustmentId,
          name: line.name,
          kind: line.kind,
          nights: line.nights,
          perNight: { amount: line.perNightMinor, currency: quote.currency },
          percent: line.percent,
          amount: { amount: line.amountMinor, currency: quote.currency },
          detail: line.detail
        })),
        total: { amount: quote.totalMinor, currency: quote.currency }
      };
    });
  }

  /** Create an adjustment rule (FR-06-04). Shape is validated in @resmart/domain. */
  async createAdjustment(tenantId: string, actorId: string | undefined, body: CreateRateAdjustmentRequest): Promise<RateAdjustmentDto> {
    const rule = {
      id: 'pending',
      name: body.name,
      kind: body.kind,
      roomId: body.roomId ?? null,
      validFrom: body.validFrom,
      validTo: body.validTo,
      daysOfWeek: body.daysOfWeek ?? null,
      minNights: body.minNights ?? null,
      percent: body.percent ?? null,
      amountMinor: body.amount?.amount ?? null,
      includedOccupancy: body.includedOccupancy ?? null,
      extraPersonMinor: body.extraPerson?.amount ?? null,
      maxOccupancy: body.maxOccupancy ?? null,
      priority: body.priority ?? 0
    };
    assertRateAdjustment({ ...rule, id: 'pending' });
    const currency = body.amount?.currency ?? body.extraPerson?.currency ?? 'EUR';

    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      if (body.roomId) {
        const [room] = await db.select().from(schema.rooms).where(eq(schema.rooms.id, body.roomId));
        if (!room) throw new NotFoundException({ code: 'NOT_FOUND', message: 'room ' + body.roomId + ' not found' });
        if (room.baseRateCurrency !== currency) {
          throw new DomainError('adjustment currency must match the room currency (single-currency launch)', 'CURRENCY_MISMATCH');
        }
      }

      const [row] = await db
        .insert(schema.rateAdjustments)
        .values({
          tenantId,
          roomId: body.roomId ?? null,
          name: body.name,
          kind: body.kind,
          validFrom: body.validFrom,
          validTo: body.validTo,
          daysOfWeek: body.daysOfWeek ?? null,
          minNights: body.minNights ?? null,
          percent: body.percent ?? null,
          amountMinor: body.amount?.amount ?? null,
          includedOccupancy: body.includedOccupancy ?? null,
          extraPersonMinor: body.extraPerson?.amount ?? null,
          maxOccupancy: body.maxOccupancy ?? null,
          priority: body.priority ?? 0,
          createdBy: actorId ?? null
        })
        .returning();
      if (!row) throw new DomainError('INTERNAL', 'rate adjustment insert returned no row');
      await this.audit.log(db, tenantId, { entityType: 'rate_adjustment', entityId: row.id, action: 'rate_adjustment.created', actorId });
      return toRateAdjustmentDto(row, currency);
    });
  }

  async listAdjustments(tenantId: string, opts: { includeInactive?: boolean } = {}): Promise<RateAdjustmentDto[]> {
    return this.tenantDb.withTenant(tenantId, async (db) => {
      const rows = await db
        .select()
        .from(schema.rateAdjustments)
        .where(opts.includeInactive ? undefined : isNull(schema.rateAdjustments.deactivatedAt))
        .orderBy(schema.rateAdjustments.priority, schema.rateAdjustments.validFrom);
      return rows.map((row) => toRateAdjustmentDto(row));
    });
  }

  /** Soft delete: a retired rule stops applying but its history stays auditable. */
  async deactivateAdjustment(tenantId: string, actorId: string | undefined, id: string, reason: string): Promise<RateAdjustmentDto> {
    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      const [existing] = await db
        .select()
        .from(schema.rateAdjustments)
        .where(and(eq(schema.rateAdjustments.id, id), isNull(schema.rateAdjustments.deactivatedAt)))
        .for('update');
      if (!existing) throw new NotFoundException({ code: 'NOT_FOUND', message: 'active adjustment ' + id + ' not found' });

      const [row] = await db
        .update(schema.rateAdjustments)
        .set({ deactivatedAt: new Date(), updatedAt: new Date() })
        .where(eq(schema.rateAdjustments.id, id))
        .returning();
      if (!row) throw new DomainError('INTERNAL', 'rate adjustment update returned no row');
      await this.audit.log(db, tenantId, {
        entityType: 'rate_adjustment',
        entityId: id,
        action: 'rate_adjustment.deactivated',
        reason,
        actorId
      });
      return toRateAdjustmentDto(row);
    });
  }
}
