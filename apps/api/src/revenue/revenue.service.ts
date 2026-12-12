import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import { and, asc, eq, gte, inArray, isNull, lte, sql } from "drizzle-orm";
import * as schema from "../db/schema";
import { TENANT_DB, TenantDb } from "../db/tenant-db";
import { DomainError, addIsoDays, suggestMinimumStay } from "@resmart/domain";
import type { RestrictionSuggestionDto, RevenueSuggestionDto } from "@resmart/contracts";
import { AuditService } from "../audit/audit.service";
import { loadRoomQuote } from "../pricing/quote";

const MAX_WINDOW_DAYS = 62;
const PICKUP_WINDOW_DAYS = 7;
const INVENTORY_STATES_FOR_DEMAND = ["provisional", "confirmed", "completed"] as const;

/**
 * Assisted RMS (T3.8, FR-07-01/03/04): deterministic, explainable price
 * recommendations from on-the-books occupancy and recent pickup.
 *
 * Autonomy is A1 (DEC-07b/DEC-08): the service only reads and stores advice.
 * There is deliberately no endpoint that applies a suggestion to a rate plan.
 * Same data in => same suggestion out; the rationale lists the inputs used.
 */
@Injectable()
export class RevenueService {
  constructor(
    @Inject(TENANT_DB) private readonly tenantDb: TenantDb,
    private readonly audit: AuditService
  ) {}

  async generate(tenantId: string, actorId: string | undefined, from: string, to: string): Promise<RevenueSuggestionDto[]> {
    const days = this.windowDays(from, to);

    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      const rooms = await db.select().from(schema.rooms).orderBy(asc(schema.rooms.name));
      const sellableRooms = rooms.filter((r) => r.technicalState === "available");
      if (sellableRooms.length === 0) return [];

      const { soldByDate, pickupByDate } = await this.demandMaps(db, from, days);

      let generated = 0;
      for (const day of days) {
        const occupancy = Math.min(1, (soldByDate.get(day) ?? 0) / sellableRooms.length);
        const pickupNights = pickupByDate.get(day) ?? 0;

        // Deterministic policy: demand signals move the rate by a fixed step, inside a band.
        let delta = 0;
        const reasons: string[] = [];
        if (occupancy >= 0.85) {
          delta += 10;
          reasons.push(`occupazione ${Math.round(occupancy * 100)}% sopra la soglia 85%`);
        } else if (occupancy <= 0.4) {
          delta -= 10;
          reasons.push(`occupazione ${Math.round(occupancy * 100)}% sotto la soglia 40%`);
        }
        if (pickupNights >= sellableRooms.length) {
          delta += 5;
          reasons.push(`pickup ${pickupNights} notti in ${PICKUP_WINDOW_DAYS} giorni`);
        } else if (pickupNights === 0 && occupancy < 0.7) {
          delta -= 5;
          reasons.push(`nessun pickup in ${PICKUP_WINDOW_DAYS} giorni`);
        }

        for (const room of sellableRooms) {
          const quote = await loadRoomQuote(db, room.id, day, addIsoDays(day, 1));
          const current = quote.nights[0]?.amountMinor ?? 0;
          if (current <= 0) continue;

          const floor = Math.round(current * 0.85);
          const ceiling = Math.round(current * 1.15);
          const target = Math.round(current * (1 + delta / 100));
          const suggested = Math.min(Math.max(target, floor), ceiling);
          const deltaPct = Math.round(((suggested - current) / current) * 100);
          if (deltaPct === 0) continue;

          const rationale = `${reasons.length > 0 ? reasons.join("; ") : "domanda stabile"}: ${deltaPct > 0 ? "+" : ""}${deltaPct}% entro il limite ${floor}-${ceiling} ${quote.currency}. Raccomandazione, nessuna applicazione automatica.`;

          const [existing] = await db
            .select({ id: schema.pricingSuggestions.id })
            .from(schema.pricingSuggestions)
            .where(
              and(
                eq(schema.pricingSuggestions.roomId, room.id),
                eq(schema.pricingSuggestions.stayDate, day),
                eq(schema.pricingSuggestions.status, "open")
              )
            );

          if (existing) {
            await db
              .update(schema.pricingSuggestions)
              .set({
                currentRateMinor: current,
                suggestedRateMinor: suggested,
                floorMinor: floor,
                ceilingMinor: ceiling,
                currency: quote.currency,
                occupancy: Math.round(occupancy * 100),
                pickupNights,
                rationale
              })
              .where(eq(schema.pricingSuggestions.id, existing.id));
          } else {
            await db.insert(schema.pricingSuggestions).values({
              tenantId,
              roomId: room.id,
              stayDate: day,
              currentRateMinor: current,
              suggestedRateMinor: suggested,
              floorMinor: floor,
              ceilingMinor: ceiling,
              currency: quote.currency,
              occupancy: Math.round(occupancy * 100),
              pickupNights,
              rationale,
              status: "open",
              createdBy: actorId ?? null
            });
          }
          generated += 1;
        }
      }

      await this.audit.log(db, tenantId, {
        entityType: "rate_plan",
        entityId: tenantId, // tenant-scoped advisory batch: no single entity mutates
        action: `revenue.suggestions_generated`,
        reason: `${from}..${to}: ${generated} suggerimenti, nessuna applicazione`,
        actorId
      });

      return this.listWithin(db, from, to, "open");
    });
  }

  async list(tenantId: string, from: string, to: string, status: "open" | "dismissed" | "all" = "open"): Promise<RevenueSuggestionDto[]> {
    return this.tenantDb.withTenant(tenantId, async (db) => this.listWithin(db, from, to, status));
  }

  async dismiss(tenantId: string, actorId: string | undefined, id: string): Promise<RevenueSuggestionDto> {
    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      const [row] = await db.select().from(schema.pricingSuggestions).where(eq(schema.pricingSuggestions.id, id)).for("update");
      if (!row) throw new NotFoundException({ code: "NOT_FOUND", message: `suggestion ${id} not found` });
      if (row.status !== "open") throw new DomainError("suggestion is already dismissed", "SUGGESTION_NOT_OPEN");

      const [updated] = await db
        .update(schema.pricingSuggestions)
        .set({ status: "dismissed", dismissedAt: new Date(), dismissedBy: actorId ?? null })
        .where(eq(schema.pricingSuggestions.id, id))
        .returning();
      if (!updated) throw new DomainError("INTERNAL", "suggestion update returned no row");

      await this.audit.log(db, tenantId, {
        entityType: "rate_plan",
        entityId: id,
        action: "revenue.suggestion_dismissed",
        actorId
      });

      const [room] = await db.select().from(schema.rooms).where(eq(schema.rooms.id, updated.roomId));
      return toDto(updated, room?.name ?? "");
    });
  }

  /**
   * FR-07-04: advise a minimum stay per room/night from the same demand inputs
   * used for prices. Nothing is applied: the only writes are suggestion rows.
   * Regenerating removes advice that no longer matches the policy, so the open
   * list always equals what the current inputs justify.
   */
  async generateRestrictions(tenantId: string, actorId: string | undefined, from: string, to: string): Promise<RestrictionSuggestionDto[]> {
    const days = this.windowDays(from, to);

    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      const rooms = await db.select().from(schema.rooms).orderBy(asc(schema.rooms.name));
      const sellableRooms = rooms.filter((r) => r.technicalState === "available");
      if (sellableRooms.length === 0) return [];

      const { soldByDate, pickupByDate } = await this.demandMaps(db, from, days);

      // Effective restriction for a room/night: room-specific row wins over the
      // property row (FR-06-03 precedence); channel rows are out of scope here.
      const restrictionRows = await db
        .select()
        .from(schema.dateRestrictions)
        .where(and(inArray(schema.dateRestrictions.stayDate, days), eq(schema.dateRestrictions.channel, "all")));
      const propertyByDate = new Map<string, schema.DateRestrictionRow>();
      const roomByKey = new Map<string, schema.DateRestrictionRow>();
      for (const row of restrictionRows) {
        if (row.roomId === null) propertyByDate.set(row.stayDate, row);
        else roomByKey.set(`${row.roomId}-${row.stayDate}`, row);
      }

      const openRows = await db
        .select()
        .from(schema.restrictionSuggestions)
        .where(
          and(
            gte(schema.restrictionSuggestions.stayDate, from),
            lte(schema.restrictionSuggestions.stayDate, addIsoDays(to, -1)),
            eq(schema.restrictionSuggestions.status, "open")
          )
        );
      const openByKey = new Map(openRows.map((row) => [`${row.roomId}-${row.stayDate}`, row]));

      let generated = 0;
      for (const day of days) {
        const occupancy = Math.min(1, (soldByDate.get(day) ?? 0) / sellableRooms.length);
        const pickupNights = pickupByDate.get(day) ?? 0;

        for (const room of sellableRooms) {
          const effective = roomByKey.get(`${room.id}-${day}`) ?? propertyByDate.get(day) ?? null;
          const suggestion = suggestMinimumStay({
            occupancy,
            pickupNights,
            sellableRooms: sellableRooms.length,
            currentMinStay: effective?.minStay ?? null,
            currentMaxStay: effective?.maxStay ?? null,
            currentStopSell: effective?.stopSell ?? false
          });
          const existing = openByKey.get(`${room.id}-${day}`);

          if (!suggestion) {
            // Stale advice (demand moved, or a restriction now matches): drop it.
            if (existing) await db.delete(schema.restrictionSuggestions).where(eq(schema.restrictionSuggestions.id, existing.id));
            continue;
          }

          const rationale = `${suggestion.reasons.join("; ")}. Raccomandazione, nessuna applicazione automatica.`;
          if (existing) {
            await db
              .update(schema.restrictionSuggestions)
              .set({
                currentMinStay: effective?.minStay ?? null,
                suggestedMinStay: suggestion.minStay,
                occupancy: Math.round(occupancy * 100),
                pickupNights,
                rationale
              })
              .where(eq(schema.restrictionSuggestions.id, existing.id));
          } else {
            await db.insert(schema.restrictionSuggestions).values({
              tenantId,
              roomId: room.id,
              stayDate: day,
              currentMinStay: effective?.minStay ?? null,
              suggestedMinStay: suggestion.minStay,
              occupancy: Math.round(occupancy * 100),
              pickupNights,
              rationale,
              status: "open",
              createdBy: actorId ?? null
            });
          }
          generated += 1;
        }
      }

      await this.audit.log(db, tenantId, {
        entityType: "date_restriction",
        entityId: tenantId, // advisory batch: no single restriction mutates
        action: "revenue.restriction_suggestions_generated",
        reason: `${from}..${to}: ${generated} suggerimenti di permanenza minima, nessuna applicazione`,
        actorId
      });

      return this.listRestrictionsWithin(db, from, to, "open");
    });
  }

  async listRestrictions(tenantId: string, from: string, to: string, status: "open" | "dismissed" | "all" = "open"): Promise<RestrictionSuggestionDto[]> {
    return this.tenantDb.withTenant(tenantId, async (db) => this.listRestrictionsWithin(db, from, to, status));
  }

  async dismissRestriction(tenantId: string, actorId: string | undefined, id: string): Promise<RestrictionSuggestionDto> {
    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      const [row] = await db.select().from(schema.restrictionSuggestions).where(eq(schema.restrictionSuggestions.id, id)).for("update");
      if (!row) throw new NotFoundException({ code: "NOT_FOUND", message: `restriction suggestion ${id} not found` });
      if (row.status !== "open") throw new DomainError("suggestion is already dismissed", "SUGGESTION_NOT_OPEN");

      const [updated] = await db
        .update(schema.restrictionSuggestions)
        .set({ status: "dismissed", dismissedAt: new Date(), dismissedBy: actorId ?? null })
        .where(eq(schema.restrictionSuggestions.id, id))
        .returning();
      if (!updated) throw new DomainError("INTERNAL", "restriction suggestion update returned no row");

      await this.audit.log(db, tenantId, {
        entityType: "date_restriction",
        entityId: id,
        action: "revenue.restriction_suggestion_dismissed",
        actorId
      });

      const [room] = await db.select().from(schema.rooms).where(eq(schema.rooms.id, updated.roomId));
      return toRestrictionDto(updated, room?.name ?? "");
    });
  }

  private windowDays(from: string, to: string): string[] {
    const days: string[] = [];
    for (let d = from; d < to; d = addIsoDays(d, 1)) {
      days.push(d);
      if (days.length > MAX_WINDOW_DAYS) throw new DomainError(`window is limited to ${MAX_WINDOW_DAYS} days`, "REVENUE_WINDOW_TOO_LONG");
    }
    return days;
  }

  private async demandMaps(
    db: Parameters<Parameters<TenantDb["withTenantTx"]>[1]>[0],
    from: string,
    days: string[]
  ): Promise<{ soldByDate: Map<string, number>; pickupByDate: Map<string, number> }> {
    const last = days[days.length - 1]!;
    const sold = await db
      .select({ date: schema.reservationRateNights.stayDate, nights: sql<number>`count(*)::int` })
      .from(schema.reservationRateNights)
      .innerJoin(schema.reservations, eq(schema.reservations.id, schema.reservationRateNights.reservationId))
      .where(
        and(
          gte(schema.reservationRateNights.stayDate, from),
          lte(schema.reservationRateNights.stayDate, last),
          inArray(schema.reservations.state, [...INVENTORY_STATES_FOR_DEMAND])
        )
      )
      .groupBy(schema.reservationRateNights.stayDate);
    const soldByDate = new Map(sold.map((row) => [row.date, Number(row.nights)]));

    const since = new Date(Date.now() - PICKUP_WINDOW_DAYS * 24 * 60 * 60 * 1000);
    const pickup = await db
      .select({ date: schema.reservationRateNights.stayDate, nights: sql<number>`count(*)::int` })
      .from(schema.reservationRateNights)
      .innerJoin(schema.reservations, eq(schema.reservations.id, schema.reservationRateNights.reservationId))
      .where(
        and(
          gte(schema.reservationRateNights.stayDate, from),
          lte(schema.reservationRateNights.stayDate, last),
          inArray(schema.reservations.state, ["provisional", "confirmed"] as const),
          sql`${schema.reservations.createdAt} >= ${since.toISOString()}`
        )
      )
      .groupBy(schema.reservationRateNights.stayDate);
    const pickupByDate = new Map(pickup.map((row) => [row.date, Number(row.nights)]));

    return { soldByDate, pickupByDate };
  }

  private async listRestrictionsWithin(
    db: Parameters<Parameters<TenantDb["withTenantTx"]>[1]>[0],
    from: string,
    to: string,
    status: "open" | "dismissed" | "all"
  ): Promise<RestrictionSuggestionDto[]> {
    const conditions = [
      gte(schema.restrictionSuggestions.stayDate, from),
      lte(schema.restrictionSuggestions.stayDate, addIsoDays(to, -1))
    ];
    if (status !== "all") conditions.push(eq(schema.restrictionSuggestions.status, status));
    if (status === "open") conditions.push(isNull(schema.restrictionSuggestions.dismissedAt));

    const rows = await db
      .select()
      .from(schema.restrictionSuggestions)
      .where(and(...conditions))
      .orderBy(asc(schema.restrictionSuggestions.stayDate), asc(schema.restrictionSuggestions.roomId));

    const roomIds = [...new Set(rows.map((r) => r.roomId))];
    const rooms = roomIds.length ? await db.select().from(schema.rooms).where(inArray(schema.rooms.id, roomIds)) : [];
    const names = new Map(rooms.map((r) => [r.id, r.name]));
    return rows.map((row) => toRestrictionDto(row, names.get(row.roomId) ?? ""));
  }

  private async listWithin(
    db: Parameters<Parameters<TenantDb["withTenantTx"]>[1]>[0],
    from: string,
    to: string,
    status: "open" | "dismissed" | "all"
  ): Promise<RevenueSuggestionDto[]> {
    const conditions = [gte(schema.pricingSuggestions.stayDate, from), lte(schema.pricingSuggestions.stayDate, addIsoDays(to, -1))];
    if (status !== "all") conditions.push(eq(schema.pricingSuggestions.status, status));
    if (status === "open") conditions.push(isNull(schema.pricingSuggestions.dismissedAt));

    const rows = await db
      .select()
      .from(schema.pricingSuggestions)
      .where(and(...conditions))
      .orderBy(asc(schema.pricingSuggestions.stayDate), asc(schema.pricingSuggestions.roomId));

    const roomIds = [...new Set(rows.map((r) => r.roomId))];
    const rooms = roomIds.length ? await db.select().from(schema.rooms).where(inArray(schema.rooms.id, roomIds)) : [];
    const names = new Map(rooms.map((r) => [r.id, r.name]));
    return rows.map((row) => toDto(row, names.get(row.roomId) ?? ""));
  }
}

function toDto(row: schema.PricingSuggestionRow, roomName: string): RevenueSuggestionDto {
  const currency = row.currency;
  return {
    id: row.id,
    roomId: row.roomId,
    roomName,
    date: row.stayDate,
    currentRate: { amount: row.currentRateMinor, currency },
    suggestedRate: { amount: row.suggestedRateMinor, currency },
    deltaPct: row.currentRateMinor === 0 ? 0 : Math.round(((row.suggestedRateMinor - row.currentRateMinor) / row.currentRateMinor) * 100),
    floor: { amount: row.floorMinor, currency },
    ceiling: { amount: row.ceilingMinor, currency },
    occupancy: row.occupancy / 100,
    pickupNights: row.pickupNights,
    rationale: row.rationale,
    status: row.status,
    createdAt: row.createdAt.toISOString()
  };
}

function toRestrictionDto(row: schema.RestrictionSuggestionRow, roomName: string): RestrictionSuggestionDto {
  return {
    id: row.id,
    roomId: row.roomId,
    roomName,
    date: row.stayDate,
    currentMinStay: row.currentMinStay,
    suggestedMinStay: row.suggestedMinStay,
    occupancy: row.occupancy / 100,
    pickupNights: row.pickupNights,
    rationale: row.rationale,
    status: row.status,
    createdAt: row.createdAt.toISOString()
  };
}
