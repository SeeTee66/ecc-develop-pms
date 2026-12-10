import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, sql } from 'drizzle-orm';
import * as schema from '../db/schema';
import { TENANT_DB, TenantDb } from '../db/tenant-db';
import { addIsoDays } from '@resmart/domain';
import type { AnalyticsDto } from '@resmart/contracts';

/**
 * Commercial KPIs (T2.6): occupancy, ADR, RevPAR — computed from the immutable
 * per-night price snapshot (`reservation_rate_nights`), never from current rates,
 * so a rate change today does not rewrite yesterday's numbers. Integers only:
 * ratios are returned as fractions, the UI formats them.
 */
@Injectable()
export class AnalyticsService {
  constructor(@Inject(TENANT_DB) private readonly tenantDb: TenantDb) {}

  async kpis(tenantId: string, from: string, to: string): Promise<AnalyticsDto> {
    const days: string[] = [];
    for (let d = from; d < to; d = addIsoDays(d, 1)) days.push(d);

    return this.tenantDb.withTenant(tenantId, async (db) => {
      const rooms = await db
        .select({ id: schema.rooms.id, technicalState: schema.rooms.technicalState })
        .from(schema.rooms);
      const sellableRooms = rooms.filter((r) => r.technicalState === 'available').length;
      const availableNights = sellableRooms * days.length;

      const sold = await db
        .select({
          date: schema.reservationRateNights.stayDate,
          amountMinor: schema.reservationRateNights.amountMinor,
          currency: schema.reservationRateNights.currency
        })
        .from(schema.reservationRateNights)
        .innerJoin(schema.reservations, eq(schema.reservations.id, schema.reservationRateNights.reservationId))
        .where(
          and(
            sql`${schema.reservationRateNights.stayDate} >= ${from}`,
            sql`${schema.reservationRateNights.stayDate} < ${to}`,
            inArray(schema.reservations.state, ['provisional', 'confirmed', 'completed'])
          )
        );

      const revenueMinor = sold.reduce((sum, row) => sum + row.amountMinor, 0);
      const soldNights = sold.length;
      const currency = sold[0]?.currency ?? 'EUR';

      const byDay = new Map<string, { soldNights: number; revenueMinor: number }>();
      for (const day of days) byDay.set(day, { soldNights: 0, revenueMinor: 0 });
      for (const row of sold) {
        const entry = byDay.get(row.date);
        if (!entry) continue;
        entry.soldNights += 1;
        entry.revenueMinor += row.amountMinor;
      }

      const ratio = (numerator: number, denominator: number): number => (denominator === 0 ? 0 : numerator / denominator);

      return {
        from,
        to,
        days: days.length,
        rooms: sellableRooms,
        availableNights,
        soldNights,
        revenue: { amount: revenueMinor, currency },
        occupancy: ratio(soldNights, availableNights),
        adr: { amount: soldNights === 0 ? 0 : Math.round(revenueMinor / soldNights), currency },
        revpar: { amount: availableNights === 0 ? 0 : Math.round(revenueMinor / availableNights), currency },
        byDay: days.map((day) => ({
          date: day,
          soldNights: byDay.get(day)!.soldNights,
          revenue: { amount: byDay.get(day)!.revenueMinor, currency }
        }))
      };
    });
  }
}
