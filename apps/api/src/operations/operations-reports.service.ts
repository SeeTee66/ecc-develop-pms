import { Inject, Injectable } from "@nestjs/common";
import { and, eq, gte, inArray, lt, lte, sql } from "drizzle-orm";
import * as schema from "../db/schema";
import { TENANT_DB, TenantDb } from "../db/tenant-db";
import { DomainError, addIsoDays } from "@resmart/domain";
import type { OperationsReportDto } from "@resmart/contracts";

const MAX_WINDOW_DAYS = 62;
const PICKUP_WINDOW_DAYS = 14;

function daysBetween(from: string, to: string): string[] {
  const days: string[] = [];
  for (let d = from; d < to; d = addIsoDays(d, 1)) days.push(d);
  return days;
}

/**
 * Operational reports (T3.9, FR-17/22): housekeeping performance, a deterministic
 * occupancy forecast and a segment split derived from real provenance links.
 *
 * Nothing here is invented: "booked" and "estimated" stay separate, the forecast
 * states its method, and segments come from actual links (group block, public
 * booking hold) rather than a guessed field.
 */
@Injectable()
export class OperationsReportsService {
  constructor(@Inject(TENANT_DB) private readonly tenantDb: TenantDb) {}

  async report(tenantId: string, from: string, to: string): Promise<OperationsReportDto> {
    const days = daysBetween(from, to);
    if (days.length === 0) throw new DomainError("to must be after from", "INVALID_REPORT_WINDOW");
    if (days.length > MAX_WINDOW_DAYS) throw new DomainError(`window is limited to ${MAX_WINDOW_DAYS} days`, "REPORT_WINDOW_TOO_LONG");

    const fromTs = new Date(`${from}T00:00:00.000Z`);
    const toTs = new Date(`${to}T00:00:00.000Z`);
    const today = new Date().toISOString().slice(0, 10);
    const sincePickup = new Date(Date.now() - PICKUP_WINDOW_DAYS * 24 * 60 * 60 * 1000);

    return this.tenantDb.withTenant(tenantId, async (db) => {
      // ── Housekeeping: tasks created in the window ──────────────────────────
      const taskRows = await db
        .select({
          id: schema.tasks.id,
          state: schema.tasks.state,
          assignedTo: schema.tasks.assignedTo,
          createdAt: schema.tasks.createdAt,
          completedAt: schema.tasks.completedAt
        })
        .from(schema.tasks)
        .where(and(gte(schema.tasks.createdAt, fromTs), lt(schema.tasks.createdAt, toTs)));

      const completed = taskRows.filter((t) => t.state === "done" && t.completedAt);
      const avgCompletionHours =
        completed.length === 0
          ? null
          : Math.round(
              (completed.reduce((sum, t) => sum + (t.completedAt!.getTime() - t.createdAt.getTime()), 0) / completed.length / (60 * 60 * 1000)) * 10
            ) / 10;

      const assigneeIds = [...new Set(completed.map((t) => t.assignedTo).filter((id): id is string => Boolean(id)))];
      // The app role has a column-level grant on users: never select the whole table.
      const assignees = assigneeIds.length
        ? await db.select({ id: schema.users.id, name: schema.users.name }).from(schema.users).where(inArray(schema.users.id, assigneeIds))
        : [];
      const names = new Map(assignees.map((u) => [u.id, u.name]));
      const byAssigneeMap = new Map<string | null, number>();
      for (const task of completed) {
        const key = task.assignedTo ?? null;
        byAssigneeMap.set(key, (byAssigneeMap.get(key) ?? 0) + 1);
      }
      const byAssignee = [...byAssigneeMap.entries()].map(([userId, done]) => ({
        userId,
        name: userId ? (names.get(userId) ?? "utente rimosso") : "non assegnato",
        done
      }));

      // ── On-the-books and capacity ─────────────────────────────────────────
      const rooms = await db.select({ id: schema.rooms.id, technicalState: schema.rooms.technicalState }).from(schema.rooms);
      const availableRooms = rooms.filter((r) => r.technicalState === "available").length;

      const booked = await db
        .select({ date: schema.reservationRateNights.stayDate, nights: sql<number>`count(*)::int` })
        .from(schema.reservationRateNights)
        .innerJoin(schema.reservations, eq(schema.reservations.id, schema.reservationRateNights.reservationId))
        .where(
          and(
            gte(schema.reservationRateNights.stayDate, from),
            lte(schema.reservationRateNights.stayDate, addIsoDays(to, -1)),
            inArray(schema.reservations.state, ["provisional", "confirmed", "completed"] as const)
          )
        )
        .groupBy(schema.reservationRateNights.stayDate);
      const bookedByDate = new Map(booked.map((row) => [row.date, Number(row.nights)]));

      const recentPickup = await db
        .select({ nights: sql<number>`count(*)::int` })
        .from(schema.reservationRateNights)
        .innerJoin(schema.reservations, eq(schema.reservations.id, schema.reservationRateNights.reservationId))
        .where(
          and(
            inArray(schema.reservations.state, ["provisional", "confirmed"] as const),
            sql`${schema.reservations.createdAt} >= ${sincePickup.toISOString()}`
          )
        );
      const pickupPace = Number(recentPickup[0]?.nights ?? 0) / PICKUP_WINDOW_DAYS;

      const byDay = days.map((date) => {
        const bookedNights = bookedByDate.get(date) ?? 0;
        const daysUntil = Math.max(0, Math.round((new Date(`${date}T00:00:00.000Z`).getTime() - new Date(`${today}T00:00:00.000Z`).getTime()) / 86_400_000));
        const expected = Math.min(Math.round(pickupPace * daysUntil), Math.max(availableRooms - bookedNights, 0));
        return {
          date,
          bookedNights,
          lowNights: bookedNights,
          highNights: Math.min(availableRooms, bookedNights + Math.max(expected, 0)),
          availableNights: availableRooms
        };
      });

      const bookedNights = byDay.reduce((sum, d) => sum + d.bookedNights, 0);
      const lowNights = byDay.reduce((sum, d) => sum + d.lowNights, 0);
      const highNights = byDay.reduce((sum, d) => sum + d.highNights, 0);

      // ── Segments from real provenance links ───────────────────────────────
      const soldRows = await db
        .select({
          reservationId: schema.reservationRateNights.reservationId,
          groupBlockId: schema.reservations.groupBlockId,
          amountMinor: schema.reservationRateNights.amountMinor,
          currency: schema.reservationRateNights.currency
        })
        .from(schema.reservationRateNights)
        .innerJoin(schema.reservations, eq(schema.reservations.id, schema.reservationRateNights.reservationId))
        .where(
          and(
            gte(schema.reservationRateNights.stayDate, from),
            lte(schema.reservationRateNights.stayDate, addIsoDays(to, -1)),
            inArray(schema.reservations.state, ["provisional", "confirmed", "completed"] as const)
          )
        );

      const holdRows = await db
        .select({ reservationId: schema.bookingHolds.reservationId })
        .from(schema.bookingHolds)
        .where(sql`${schema.bookingHolds.reservationId} is not null`);
      const engineReservations = new Set(holdRows.map((h) => h.reservationId).filter((id): id is string => Boolean(id)));

      const segmentAgg = new Map<string, { reservations: Set<string>; roomNights: number; revenueMinor: number }>();
      for (const row of soldRows) {
        const segment = row.groupBlockId ? "group" : engineReservations.has(row.reservationId) ? "booking_engine" : "direct";
        const entry = segmentAgg.get(segment) ?? { reservations: new Set<string>(), roomNights: 0, revenueMinor: 0 };
        entry.reservations.add(row.reservationId);
        entry.roomNights += 1;
        entry.revenueMinor += row.amountMinor;
        segmentAgg.set(segment, entry);
      }
      const currency = soldRows[0]?.currency ?? "EUR";
      const segments = (["direct", "booking_engine", "group"] as const).map((segment) => {
        const entry = segmentAgg.get(segment);
        return {
          segment,
          reservations: entry?.reservations.size ?? 0,
          roomNights: entry?.roomNights ?? 0,
          revenue: { amount: entry?.revenueMinor ?? 0, currency }
        };
      });

      return {
        from,
        to,
        housekeeping: {
          total: taskRows.length,
          pending: taskRows.filter((t) => t.state === "pending").length,
          inProgress: taskRows.filter((t) => t.state === "in_progress").length,
          done: completed.length,
          avgCompletionHours,
          byAssignee
        },
        forecast: {
          horizonDays: days.length,
          bookedNights,
          projectedNightsLow: lowNights,
          projectedNightsHigh: highNights,
          availableNights: byDay.reduce((sum, d) => sum + d.availableNights, 0),
          method: `stima deterministica: notti prenotate + pickup medio giornaliero (${PICKUP_WINDOW_DAYS} giorni) × giorni mancanti, limitata alla capacita; i valori stimati non sono prenotati`,
          generatedAt: new Date().toISOString(),
          byDay
        },
        segments
      };
    });
  }
}
