import { NotFoundException } from '@nestjs/common';
import { and, eq, isNull, or } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '../db/schema';
import { DomainError, quoteStay, type RatePlan } from '@resmart/domain';

export type TenantSchemaDb = NodePgDatabase<typeof schema>;

export interface QuoteNight {
  date: string;
  amountMinor: number;
  planId: string | null;
}

export interface LoadedQuote {
  roomId: string;
  checkIn: string;
  checkOut: string;
  currency: string;
  nights: QuoteNight[];
  totalMinor: number;
}

/**
 * Single implementation of "what does this room cost for these dates", shared by
 * the quote endpoint and the reservation price snapshot (T1.2). Keeping one
 * loader guarantees the price a guest is quoted is the price that gets stored.
 *
 * Plans in another currency are a configuration conflict, not a conversion:
 * the launch is single-currency (DEC-13), so we refuse instead of guessing.
 */
export async function loadRoomQuote(
  db: TenantSchemaDb,
  roomId: string,
  checkIn: string,
  checkOut: string
): Promise<LoadedQuote> {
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
    currency: room.baseRateCurrency,
    nights: quote.nights,
    totalMinor: quote.totalMinor
  };
}
