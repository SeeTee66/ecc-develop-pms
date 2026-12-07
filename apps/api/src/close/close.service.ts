import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, lte, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '../db/schema';
import type { BusinessDateCloseRow } from '../db/schema';
import { TENANT_DB } from '../db/tenant-db';
import type { TenantDb } from '../db/tenant-db';
import { AuditService } from '../audit/audit.service';
import { OutboxService } from '../events/outbox.service';
import {
  assertCanAdvance,
  assertCanRun,
  assertReconciled,
  businessDate,
  hasNightOn,
  nextStepAfter,
  type BusinessDate,
  type CloseStep
} from '@resmart/domain';
import type { CloseRunDto } from '@resmart/contracts';
import { DomainError } from '../common/errors';

type Db = NodePgDatabase<typeof schema>;

function toCloseRunDto(row: BusinessDateCloseRow | null | undefined): CloseRunDto | null {
  if (!row) return null;
  return {
    businessDate: row.businessDate,
    state: row.state,
    step: row.step,
    postedNights: row.postedNights,
    error: row.error ?? null,
    startedAt: row.startedAt.toISOString(),
    closedAt: row.closedAt ? row.closedAt.toISOString() : null
  };
}

/**
 * Business-date close (spec §3.3, FR-04-06, E2E-08, DEC-13).
 *
 * One state machine: prerequisites -> room_nights -> reconciliation -> advance.
 * Every step runs in its OWN transaction that commits the next-step checkpoint,
 * so a crash anywhere resumes from the checkpoint; every write is idempotent
 * (unique keys / guarded updates), so resuming never double-posts or
 * double-advances the business date.
 */
@Injectable()
export class CloseService {
  constructor(
    @Inject(TENANT_DB) private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService
  ) {}

  /**
   * Close `requestedDate` (property-local); defaults to the tenant's current business date.
   * Re-invocation of an in-flight date RESUMES the run; a closed date is rejected idempotently.
   */
  async close(tenantId: string, actorId: string, requestedDate?: string): Promise<CloseRunDto> {
    const tenant = await this.tenantDb.withAdmin(async (db) => {
      const [row] = await db.select().from(schema.tenants).where(eq(schema.tenants.id, tenantId)).limit(1);
      return row ?? null;
    });
    if (!tenant) throw new DomainError('TENANT_NOT_FOUND', `tenant ${tenantId} not found`);

    const target = businessDate(requestedDate ?? tenant.businessDate, tenant.timezone);
    const current = { date: tenant.businessDate, timezone: tenant.timezone };

    let run = await this.readRun(tenantId, target.date);
    assertCanRun(run ? { ...run, businessDate: target } : null, target, current);

    if (!run) {
      await this.tenantDb.withTenantTx(tenantId, async (db) =>
        db
          .insert(schema.businessDateCloses)
          .values({
            tenantId,
            businessDate: target.date,
            state: 'running',
            step: 'prerequisites',
            postedNights: 0
          })
          .onConflictDoNothing()
      );
      run = (await this.readRun(tenantId, target.date))!;
    }
    if (run.state === 'closed') {
      // A concurrent close finished between our check and this point.
      throw new DomainError('CLOSE_ALREADY_CLOSED', `${target.date} is already closed`);
    }

    let step: CloseStep | 'done' = run.step;
    while (step !== 'done') {
      const viaAdmin = step === 'advance';
      try {
        if (step === 'prerequisites') await this.stepPrerequisites(tenantId, target.date);
        else if (step === 'room_nights') await this.stepRoomNights(tenantId, target.date);
        else if (step === 'reconciliation') await this.stepReconciliation(tenantId, target.date);
        else await this.stepAdvance(tenantId, target, actorId);
      } catch (error) {
        // Persist the failure reason so the UI can show WHY the close is stuck.
        const message = (error instanceof Error ? error.message : String(error)).slice(0, 1000);
        await this.tenantDb[viaAdmin ? 'withTenantAdminTx' : 'withTenantTx'](tenantId, async (db) =>
          db
            .update(schema.businessDateCloses)
            .set({ error: message })
            .where(and(eq(schema.businessDateCloses.tenantId, tenantId), eq(schema.businessDateCloses.businessDate, target.date)))
        );
        throw error;
      }
      step = nextStepAfter(step);
    }

    const closed = (await this.readRun(tenantId, target.date))!;
    const dto = toCloseRunDto(closed);
    if (!dto) throw new DomainError('INTERNAL', 'close run row disappeared after close'); // unreachable
    return dto;
  }

  /** Current state of the close for the date (GET; null = nothing in flight). */
  async status(tenantId: string, requestedDate?: string): Promise<CloseRunDto | null> {
    const tenant = await this.tenantDb.withAdmin(async (db) => {
      const [row] = await db.select().from(schema.tenants).where(eq(schema.tenants.id, tenantId)).limit(1);
      return row ?? null;
    });
    if (!tenant) return null;
    return toCloseRunDto(await this.readRun(tenantId, requestedDate ?? tenant.businessDate));
  }

  // ------------------------------------------------------------------ steps

  /** Precondition (spec §3.3): no in-house guest scheduled to check out on the date. */
  private async stepPrerequisites(tenantId: string, date: string): Promise<void> {
    await this.tenantDb.withTenantTx(tenantId, async (db) => {
      const [cnt] = await db
        .select({ n: sql<number>`count(*)` })
        .from(schema.stays)
        .innerJoin(schema.reservations, eq(schema.stays.reservationId, schema.reservations.id))
        .where(and(inArray(schema.stays.state, ['in_house']), eq(schema.reservations.checkOut, date)));
      // pg returns count(*) as a string (bigint); coerce for strict comparisons
      const pending = Number(cnt?.n ?? 0);

      if (pending > 0) {
        throw new DomainError(
          'CLOSE_PREREQUISITE_FAILED',
          `${pending} in-house stay(s) are scheduled to check out on ${date}; formalize the check-out (stay -> finished) before closing`
        );
      }

      await this.checkpoint(db, tenantId, date, 'room_nights');
    });
  }

  /** Post every room-night spent on the date. Idempotent via the dedupe key. */
  private async stepRoomNights(tenantId: string, date: string): Promise<void> {
    await this.tenantDb.withTenantTx(tenantId, async (db) => {
      const stays = await db
        .select({
          stayId: schema.stays.id,
          roomId: schema.stays.roomId,
          state: schema.stays.state,
          checkIn: schema.reservations.checkIn,
          checkOut: schema.reservations.checkOut
        })
        .from(schema.stays)
        .innerJoin(schema.reservations, eq(schema.stays.reservationId, schema.reservations.id))
        .where(
          and(
            inArray(schema.stays.state, ['in_house', 'finished']),
            lte(schema.reservations.checkIn, date),
            sql`${schema.reservations.checkOut} > ${date}`
          )
        );

      const due = stays.filter((s) => hasNightOn(s.state, s.checkIn, s.checkOut, date));
      if (due.length > 0) {
        await db
          .insert(schema.businessDateRoomNights)
          .values(due.map((s) => ({ tenantId, roomId: s.roomId, stayId: s.stayId, businessDate: date })))
          .onConflictDoNothing();
      }

      const [cnt] = await db
        .select({ n: sql<number>`count(*)` })
        .from(schema.businessDateRoomNights)
        .where(and(eq(schema.businessDateRoomNights.tenantId, tenantId), eq(schema.businessDateRoomNights.businessDate, date)));
      const posted = Number(cnt?.n ?? 0);

      await this.checkpoint(db, tenantId, date, 'reconciliation', posted);
    });
  }

  /**
   * E2E-08: posted must equal the independently recomputed expected count,
   * otherwise the close FAILS (the run stays at this step, error recorded) —
   * a close never advances on numbers it cannot prove.
   */
  private async stepReconciliation(tenantId: string, date: string): Promise<void> {
    await this.tenantDb.withTenantTx(tenantId, async (db) => {
      const stays = await db
        .select({ state: schema.stays.state, checkIn: schema.reservations.checkIn, checkOut: schema.reservations.checkOut })
        .from(schema.stays)
        .innerJoin(schema.reservations, eq(schema.stays.reservationId, schema.reservations.id))
        .where(
          and(
            inArray(schema.stays.state, ['in_house', 'finished']),
            lte(schema.reservations.checkIn, date),
            sql`${schema.reservations.checkOut} > ${date}`
          )
        );
      const expected = stays.filter((s) => hasNightOn(s.state, s.checkIn, s.checkOut, date)).length;

      const [cnt] = await db
        .select({ n: sql<number>`count(*)` })
        .from(schema.businessDateRoomNights)
        .where(and(eq(schema.businessDateRoomNights.tenantId, tenantId), eq(schema.businessDateRoomNights.businessDate, date)));
      const posted = Number(cnt?.n ?? 0);

      assertReconciled(posted, expected, date);

      await this.checkpoint(db, tenantId, date, 'advance', posted);
    });
  }

  /**
   * Advance the tenant's business date exactly once, atomically with the close
   * being marked closed + the outbox/audit entries (one admin-scope transaction:
   * the superuser client carries the tenant GUC, so FORCE RLS still scopes its
   * tenant-table writes to this tenant).
   *
   * FR-04-06 "avanza UNA SOLA volta": the pointer update is guarded on the old
   * value, and we pre-read it in the same transaction. If a concurrent close
   * advances the pointer first, we mark our run closed WITHOUT moving the
   * pointer a second time (EvalPlanQual re-evaluates the guard under READ
   * COMMITTED, so at most one of the racing updates can ever match).
   */
  private async stepAdvance(tenantId: string, target: BusinessDate, actorId: string): Promise<void> {
    await this.tenantDb.withTenantAdminTx(tenantId, async (db) => {
      const [tenantRow] = await db
        .select({ businessDate: schema.tenants.businessDate })
        .from(schema.tenants)
        .where(eq(schema.tenants.id, tenantId))
        .limit(1);

      const current: BusinessDate = tenantRow
        ? { date: tenantRow.businessDate, timezone: target.timezone }
        : { ...target };

      if (current.date !== target.date) {
        // A concurrent close advanced the pointer while this run was executing
        // (double-click / retry race, E2E-08): the date closed, the pointer
        // moved exactly once — just mark this run closed and move on.
        await db
          .update(schema.businessDateCloses)
          .set({ state: 'closed', step: 'advance', closedAt: new Date(), error: null })
          .where(and(eq(schema.businessDateCloses.tenantId, tenantId), eq(schema.businessDateCloses.businessDate, target.date)));
        await this.audit.log(db, tenantId, {
          entityType: 'business_date',
          entityId: tenantId,
          action: 'business_date.concurrent_close',
          actorId,
          reason: `${target.date} was closed by a concurrent run; pointer already at ${current.date}`
        });
        return;
      }

      // Domain rule (single source of truth): the pointer must still hold the
      // date being closed; returns the new date.
      const next = assertCanAdvance(current, target);

      // Guarded on the old value: if a concurrent advance commits between the
      // read above and this write, the WHERE matches 0 rows (EvalPlanQual
      // re-checks the WHERE after the wait under READ COMMITTED) — the pointer
      // moves exactly once, full stop.
      const update = await db
        .update(schema.tenants)
        .set({ businessDate: next.date })
        .where(and(eq(schema.tenants.id, tenantId), eq(schema.tenants.businessDate, target.date)));
      const advanced = Number((update as unknown as { rowCount?: number }).rowCount ?? 0) > 0;

      // Only the race winner emits the first-class business_date.closed event.
      if (advanced) {
        await this.outbox.publish(db, tenantId, {
          eventType: 'business_date.closed',
          aggregateId: tenantId,
          payload: { businessDate: target.date, nextBusinessDate: next.date },
          correlationId: tenantId
        });
      }

      await db
        .update(schema.businessDateCloses)
        .set({ state: 'closed', step: 'advance', closedAt: new Date(), error: null })
        .where(and(eq(schema.businessDateCloses.tenantId, tenantId), eq(schema.businessDateCloses.businessDate, target.date)));

      await this.audit.log(db, tenantId, {
        entityType: 'business_date',
        entityId: tenantId,
        action: advanced ? 'business_date.closed' : 'business_date.concurrent_close',
        actorId,
        reason: advanced ? `${target.date} -> ${next.date}` : `${target.date} was already advanced by a concurrent run`
      });
    });
  }

  // --------------------------------------------------------------- plumbing

  /** Checkpoint: the row's `step` always holds the NEXT step to execute. */
  private async checkpoint(db: Db, tenantId: string, date: string, step: CloseStep, postedNights?: number): Promise<void> {
    await db
      .update(schema.businessDateCloses)
      .set({ step, error: null, ...(postedNights !== undefined ? { postedNights } : {}) })
      .where(and(eq(schema.businessDateCloses.tenantId, tenantId), eq(schema.businessDateCloses.businessDate, date)));
  }

  private async readRun(tenantId: string, date: string): Promise<BusinessDateCloseRow | null> {
    return this.tenantDb.withTenant(tenantId, async (db) => {
      const [row] = await db
        .select()
        .from(schema.businessDateCloses)
        .where(and(eq(schema.businessDateCloses.tenantId, tenantId), eq(schema.businessDateCloses.businessDate, date)))
        .limit(1);
      return row ?? null;
    });
  }
}
