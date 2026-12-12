import { NotFoundException } from '@nestjs/common';
import { and, eq, gte, isNull, lte, or } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '../db/schema';
import { DomainError, applyRateAdjustments, quoteStay, type RateAdjustment, type RatePlan, type QuoteAdjustmentLine } from '@resmart/domain';

export type TenantSchemaDb = NodePgDatabase<typeof schema>;

export interface QuoteNight {
  date: string;
  amountMinor: number;
  planId: string | null;
  source: 'base' | 'plan' | 'calendar';
  calendarScope: 'room' | 'property' | null;
}

export interface LoadedQuote {
  roomId: string;
  checkIn: string;
  checkOut: string;
  currency: string;
  nights: QuoteNight[];
  subtotalMinor: number; // nightly sum before adjustments
  adjustments: QuoteAdjustmentLine[]; // one line per applied rule
  totalMinor: number; // always subtotalMinor + sum(adjustments)
}

/**
 * Single implementation of "what does this room cost for these dates", shared by
 * the quote endpoint and the reservation price snapshot (T1.2, FR-06-04).
 * One loader guarantees the price a guest is quoted is the price stored, and
 * that adjustments are computed from the same snapshot as the nightly rates.
 *
 * Plans in another currency are a configuration conflict, not a conversion:
 * the launch is single-currency (DEC-13), so we refuse instead of guessing.
 */
export async function loadRoomQuote(
  db: TenantSchemaDb,
  roomId: string,
  checkIn: string,
  checkOut: string,
  opts: { occupancy?: number } = {}
): Promise<LoadedQuote> {
  const [room] = await db.select().from(schema.rooms).where(eq(schema.rooms.id, roomId));
  if (!room) throw new NotFoundException({ code: 'NOT_FOUND', message: 'room ' + roomId + ' not found' });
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
        'rate plan ' + row.name + ' is in ' + row.currency + ', room is in ' + room.baseRateCurrency,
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
      maxRateMinor: row.maxRateMinor,
      basePlanId: row.basePlanId,
      derivationKind: row.derivationKind,
      derivationValue: row.derivationValue,
      rounding: row.rounding
    };
  });

  // Calendar layer (FR-06-06): explicit per-night prices for this room or the
  // whole property, loaded from the same snapshot as the plans.
  const overrides = await db
    .select({
      id: schema.dateRates.id,
      roomId: schema.dateRates.roomId,
      stayDate: schema.dateRates.stayDate,
      amountMinor: schema.dateRates.amountMinor
    })
    .from(schema.dateRates)
    .where(
      and(
        gte(schema.dateRates.stayDate, checkIn),
        lte(schema.dateRates.stayDate, checkOut),
        or(isNull(schema.dateRates.roomId), eq(schema.dateRates.roomId, roomId))
      )
    );

  const quote = quoteStay(plans, {
    roomId,
    checkIn,
    checkOut,
    baseRateMinor: room.baseRateMinor,
    calendarRates: overrides.map((row) => ({
      id: row.id,
      roomId: row.roomId,
      stayDate: row.stayDate,
      amountMinor: row.amountMinor
    }))
  });

  // Price adjustments (FR-06-04): only rules whose window overlaps the stay,
  // active, and scoped to this room or the whole property.
  const adjustmentRows = await db
    .select()
    .from(schema.rateAdjustments)
    .where(
      and(
        isNull(schema.rateAdjustments.deactivatedAt),
        lte(schema.rateAdjustments.validFrom, checkOut),
        gte(schema.rateAdjustments.validTo, checkIn),
        or(isNull(schema.rateAdjustments.roomId), eq(schema.rateAdjustments.roomId, roomId))
      )
    );

  const adjustments: RateAdjustment[] = adjustmentRows.map((row) => ({
    id: row.id,
    name: row.name,
    kind: row.kind,
    roomId: row.roomId,
    validFrom: row.validFrom,
    validTo: row.validTo,
    daysOfWeek: row.daysOfWeek ? row.daysOfWeek.map((d) => Number(d)) : null,
    minNights: row.minNights,
    percent: row.percent,
    amountMinor: row.amountMinor,
    includedOccupancy: row.includedOccupancy,
    extraPersonMinor: row.extraPersonMinor,
    maxOccupancy: row.maxOccupancy,
    priority: row.priority
  }));

  const applied = applyRateAdjustments(quote.nights, { roomId, occupancy: opts.occupancy ?? 1 }, adjustments);

  return {
    roomId,
    checkIn,
    checkOut,
    currency: room.baseRateCurrency,
    nights: quote.nights,
    subtotalMinor: quote.totalMinor,
    adjustments: applied.lines,
    totalMinor: applied.totalMinor
  };
}
