import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import { createHash } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, lte, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import * as schema from "../db/schema";
import { TENANT_DB, TenantDb } from "../db/tenant-db";
import {
  DomainError,
  actionBudgetExhausted,
  assertActionBudget,
  assertRelativeTrigger,
  relativeTriggerDueDate,
  relativeTriggerStillValid
} from "@resmart/domain";
import { AUTOMATION_DATE_DUE_EVENT } from "@resmart/contracts";
import type {
  AutomationDispatchResultDto,
  AutomationRuleDto,
  AutomationRunDto,
  AutomationRunStatus,
  AutomationSettingsDto,
  AutomationSimulationDto,
  EventDto,
  CreateAutomationRuleRequest
} from "@resmart/contracts";
import { AuditService } from "../audit/audit.service";

type Db = NodePgDatabase<typeof schema>;
const MAX_EVENTS_PER_DISPATCH = 50;

/** FR-23-08 limits: three attempts per run, then the error queue ('dead'). */
export const AUTOMATION_MAX_ATTEMPTS = 3;
const DEFAULT_RETRY_BASE_MS = 60_000;
const MAX_DUE_RUNS_PER_TICK = 20;

/** FR-23-03: synthetic outbox event the worker materializes for relative-date triggers. */
const DATE_TRIGGER_EVENT = AUTOMATION_DATE_DUE_EVENT;
/** A relative trigger only fires for reservations that are still going to happen. */
const LIVE_RESERVATION_STATES: Array<"provisional" | "confirmed"> = ["provisional", "confirmed"];

/**
 * Deterministic aggregate id for a date-trigger cause: the same reservation,
 * anchor and due date always map to the same id, so the outbox unique
 * (aggregate_id, version) turns re-materialization into a no-op.
 */
export function dateTriggerAggregateId(reservationId: string, anchor: string, dueDate: string): string {
  const bytes = createHash("sha1").update(`automation.date_due:${reservationId}:${anchor}:${dueDate}`).digest().subarray(0, 16);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x50; // version 5 shape
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80; // RFC 4122 variant
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export interface DateTriggerMaterialization {
  rules: number;
  eventsCreated: number;
}

export interface DateTriggerTick extends DateTriggerMaterialization {
  executed: number;
  skipped: number;
  failed: number;
}

/** FR-23-01: pending outbox events drained by the worker through the event rules. */
export interface EventDrainTick {
  processedEvents: number;
  executed: number;
  skipped: number;
  failed: number;
}

interface BudgetWindow {
  businessDate: string;
  timezone: string;
}

/** Exponential backoff: base, 2x base, ... read at call time so tests can shrink it. */
export function automationRetryBaseMs(): number {
  const configured = Number(process.env.AUTOMATION_RETRY_BASE_MS);
  return Number.isFinite(configured) && configured > 0 ? Math.floor(configured) : DEFAULT_RETRY_BASE_MS;
}

export function automationBackoffMs(attempts: number): number {
  return automationRetryBaseMs() * 2 ** Math.max(0, attempts - 1);
}

function toRuleDto(row: schema.AutomationRuleRow): AutomationRuleDto {
  return {
    id: row.id,
    name: row.name,
    eventType: row.eventType,
    triggerKind: row.triggerKind,
    anchor: row.anchor ?? null,
    offsetDays: row.offsetDays ?? null,
    taskType: row.taskType,
    title: row.title,
    enabled: row.enabled,
    maxRunsPerDay: row.maxRunsPerDay ?? null,
    version: row.version,
    createdAt: row.createdAt.toISOString()
  };
}

export interface AutomationRetryTick {
  attempted: number;
  executed: number;
  failed: number;
  dead: number;
}

/**
 * Deterministic automation engine (T4.1, FR-23-01/04/07/09, DEC-16) with the
 * retry/error-queue semantics of FR-23-08.
 *
 * Rules read outbox events and may only create operational tasks. There is no
 * spending, messaging or pricing action, and the same cause can never produce a
 * second effect: a unique run row per (rule, event) is the idempotency key.
 * A failed action keeps the attempt count, the last error and the next due
 * time; after the last attempt the run sits in the error queue ('dead') until
 * an operator retries it explicitly, resuming from its checkpoint (a task
 * already created is never created twice).
 * A tenant-level kill switch stops new executions and explicit retries.
 */
@Injectable()
export class AutomationService {
  constructor(
    @Inject(TENANT_DB) private readonly tenantDb: TenantDb,
    private readonly audit: AuditService
  ) {}

  async listRules(tenantId: string): Promise<AutomationRuleDto[]> {
    return this.tenantDb.withTenant(tenantId, async (db) => {
      const rows = await db.select().from(schema.automationRules).orderBy(asc(schema.automationRules.createdAt));
      return rows.map(toRuleDto);
    });
  }

  async createRule(tenantId: string, actorId: string | undefined, body: CreateAutomationRuleRequest): Promise<AutomationRuleDto> {
    const triggerKind = body.triggerKind ?? "event";
    let eventType: string;
    let anchor: "arrival" | "departure" | null = null;
    let offsetDays: number | null = null;
    if (triggerKind === "date_relative") {
      const trigger = assertRelativeTrigger(body.anchor ?? "", body.offsetDays ?? Number.NaN);
      anchor = trigger.anchor;
      offsetDays = trigger.offsetDays;
      eventType = DATE_TRIGGER_EVENT;
    } else {
      eventType = (body.eventType ?? "").trim();
      if (!eventType) throw new DomainError("event rules require an eventType", "AUTOMATION_TRIGGER_INVALID");
    }
    const maxRunsPerDay = assertActionBudget(body.maxRunsPerDay ?? null);

    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      const [duplicate] = await db
        .select({ id: schema.automationRules.id })
        .from(schema.automationRules)
        .where(sql`lower(${schema.automationRules.name}) = ${body.name.trim().toLowerCase()}`);
      if (duplicate) throw new DomainError("a rule with this name already exists", "RULE_EXISTS");

      const [row] = await db
        .insert(schema.automationRules)
        .values({
          tenantId,
          name: body.name.trim(),
          eventType,
          triggerKind,
          anchor,
          offsetDays,
          taskType: body.taskType,
          title: body.title.trim(),
          enabled: true,
          maxRunsPerDay,
          createdBy: actorId ?? null
        })
        .returning();
      if (!row) throw new DomainError("INTERNAL", "rule insert returned no row");

      await this.audit.log(db, tenantId, {
        entityType: "task",
        entityId: row.id,
        action: "automation.rule_created",
        reason:
          triggerKind === "date_relative"
            ? `${row.name} on ${row.anchor} ${row.offsetDays! >= 0 ? "+" : ""}${row.offsetDays} giorni`
            : `${row.name} on ${row.eventType}`,
        actorId
      });
      return toRuleDto(row);
    });
  }

  async setEnabled(tenantId: string, actorId: string | undefined, id: string, enabled: boolean): Promise<AutomationRuleDto> {
    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      const [existing] = await db.select().from(schema.automationRules).where(eq(schema.automationRules.id, id)).for("update");
      if (!existing) throw new NotFoundException({ code: "NOT_FOUND", message: `rule ${id} not found` });

      const [row] = await db
        .update(schema.automationRules)
        .set({ enabled, updatedAt: new Date() })
        .where(eq(schema.automationRules.id, id))
        .returning();
      if (!row) throw new DomainError("INTERNAL", "rule update returned no row");

      await this.audit.log(db, tenantId, {
        entityType: "task",
        entityId: id,
        action: enabled ? "automation.rule_enabled" : "automation.rule_disabled",
        actorId
      });
      return toRuleDto(row);
    });
  }

  async settings(tenantId: string): Promise<AutomationSettingsDto> {
    return this.tenantDb.withTenant(tenantId, async (db) => {
      const [row] = await db.select().from(schema.automationSettings).where(eq(schema.automationSettings.tenantId, tenantId));
      return { paused: row?.paused ?? false, updatedAt: row?.updatedAt ? row.updatedAt.toISOString() : null };
    });
  }

  async setPaused(tenantId: string, actorId: string | undefined, paused: boolean): Promise<AutomationSettingsDto> {
    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      const [row] = await db
        .insert(schema.automationSettings)
        .values({ tenantId, paused, updatedBy: actorId ?? null, updatedAt: new Date() })
        .onConflictDoUpdate({
          target: schema.automationSettings.tenantId,
          set: { paused, updatedBy: actorId ?? null, updatedAt: new Date() }
        })
        .returning();
      if (!row) throw new DomainError("INTERNAL", "settings upsert returned no row");

      await this.audit.log(db, tenantId, {
        entityType: "task",
        entityId: tenantId,
        action: paused ? "automation.paused" : "automation.resumed",
        actorId
      });
      return { paused: row.paused, updatedAt: row.updatedAt.toISOString() };
    });
  }

  async listRuns(tenantId: string, ruleId?: string, status?: AutomationRunStatus): Promise<AutomationRunDto[]> {
    return this.tenantDb.withTenant(tenantId, async (db) => {
      const conditions = [];
      if (ruleId) conditions.push(eq(schema.automationRuns.ruleId, ruleId));
      if (status) conditions.push(eq(schema.automationRuns.status, status));
      const rows = await db
        .select()
        .from(schema.automationRuns)
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .orderBy(desc(schema.automationRuns.id))
        .limit(100);
      return this.withNames(db, rows);
    });
  }

  /**
   * Read-only preview: what the rule would do with this event, without writing
   * anything (FR-23-06 simulation).
   */
  async simulate(tenantId: string, ruleId: string, eventId: number): Promise<AutomationSimulationDto> {
    return this.tenantDb.withTenant(tenantId, async (db) => {
      const [rule] = await db.select().from(schema.automationRules).where(eq(schema.automationRules.id, ruleId));
      if (!rule) throw new NotFoundException({ code: "NOT_FOUND", message: `rule ${ruleId} not found` });
      const [event] = await db.select().from(schema.outbox).where(eq(schema.outbox.id, eventId));
      if (!event) throw new NotFoundException({ code: "NOT_FOUND", message: `event ${eventId} not found` });

      if (!rule.enabled) return { ruleId, eventId, wouldRun: false, taskTitle: null, reason: "regola disattivata" };
      if (event.eventType !== rule.eventType) {
        return { ruleId, eventId, wouldRun: false, taskTitle: null, reason: `evento ${event.eventType} non corrisponde a ${rule.eventType}` };
      }
      const roomId = (event.payload as { roomId?: unknown } | null)?.roomId;
      if (typeof roomId !== "string") {
        return { ruleId, eventId, wouldRun: false, taskTitle: null, reason: "evento senza camera: azione non applicabile" };
      }
      const [already] = await db
        .select({ id: schema.automationRuns.id })
        .from(schema.automationRuns)
        .where(and(eq(schema.automationRuns.ruleId, ruleId), eq(schema.automationRuns.eventId, eventId)));
      if (already) return { ruleId, eventId, wouldRun: false, taskTitle: null, reason: "causa già eseguita per questa regola" };
      if (rule.maxRunsPerDay !== null) {
        const window = await this.budgetWindow(tenantId);
        const actionsToday = await this.countActionsToday(db, ruleId, window);
        if (actionBudgetExhausted(actionsToday, rule.maxRunsPerDay)) {
          return {
            ruleId,
            eventId,
            wouldRun: false,
            taskTitle: null,
            reason: `budget giornaliero esaurito (${actionsToday}/${rule.maxRunsPerDay})`
          };
        }
      }

      return { ruleId, eventId, wouldRun: true, taskTitle: rule.title, reason: "la regola creerebbe un task, nessun invio o addebito" };
    });
  }

  async listEvents(tenantId: string): Promise<EventDto[]> {
    return this.tenantDb.withTenant(tenantId, async (db) => {
      const rows = await db.select().from(schema.outbox).orderBy(desc(schema.outbox.id)).limit(50);
      return rows.map((row) => ({
        id: row.id,
        tenantId: row.tenantId,
        eventType: row.eventType,
        aggregateId: row.aggregateId,
        version: row.version,
        payload: (row.payload ?? {}) as Record<string, unknown>,
        correlationId: row.correlationId,
        occurredAt: row.occurredAt.toISOString(),
        publishedAt: row.publishedAt ? row.publishedAt.toISOString() : null
      }));
    });
  }

  /** Drain pending outbox events (or a single one) through the enabled rules. */
  async dispatch(
    tenantId: string,
    actorId: string | undefined,
    eventId?: number,
    options?: { eventTypes?: string[] }
  ): Promise<AutomationDispatchResultDto> {
    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      const [settings] = await db.select().from(schema.automationSettings).where(eq(schema.automationSettings.tenantId, tenantId));
      if (settings?.paused) throw new DomainError("automation is paused: resume before dispatching", "AUTOMATION_PAUSED");

      const events = eventId
        ? await db.select().from(schema.outbox).where(eq(schema.outbox.id, eventId)).limit(1)
        : await db
            .select()
            .from(schema.outbox)
            .where(
              options?.eventTypes?.length
                ? and(isNull(schema.outbox.publishedAt), inArray(schema.outbox.eventType, options.eventTypes))
                : isNull(schema.outbox.publishedAt)
            )
            .orderBy(asc(schema.outbox.id))
            .limit(MAX_EVENTS_PER_DISPATCH);
      if (eventId && events.length === 0) throw new NotFoundException({ code: "NOT_FOUND", message: `event ${eventId} not found` });

      const eventTypes = [...new Set(events.map((e) => e.eventType))];
      const rules = eventTypes.length
        ? await db
            .select()
            .from(schema.automationRules)
            .where(and(eq(schema.automationRules.enabled, true), inArray(schema.automationRules.eventType, eventTypes)))
        : [];
      const budget = rules.some((r) => r.maxRunsPerDay !== null) ? await this.budgetWindow(tenantId) : null;

      const runs: schema.AutomationRunRow[] = [];
      let executed = 0;
      let skipped = 0;
      let failed = 0;

      for (const event of events) {
        for (const rule of rules.filter((r) => r.eventType === event.eventType)) {
          const run = await this.executeRule(db, tenantId, actorId, rule, event, budget);
          if (!run) {
            skipped += 1;
            continue;
          }
          runs.push(run);
          if (run.status === "executed") executed += 1;
          else if (run.status === "skipped") skipped += 1;
          else failed += 1;
        }
        // Mark as published only after every matching rule was considered.
        await db.update(schema.outbox).set({ publishedAt: new Date() }).where(eq(schema.outbox.id, event.id));
      }

      return { processedEvents: events.length, executed, skipped, failed, runs: await this.withNames(db, runs) };
    });
  }

  /**
   * Explicit operator retry of a failed (or dead-lettered) run, FR-23-08.
   * Resumes from the run's checkpoint: if the task already exists the ledger
   * only catches up, nothing is duplicated.
   */
  async retryRun(tenantId: string, actorId: string | undefined, runId: string): Promise<AutomationRunDto> {
    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      const [settings] = await db.select().from(schema.automationSettings).where(eq(schema.automationSettings.tenantId, tenantId));
      if (settings?.paused) throw new DomainError("automation is paused: resume before retrying", "AUTOMATION_PAUSED");

      const [run] = await db.select().from(schema.automationRuns).where(eq(schema.automationRuns.id, runId)).for("update");
      if (!run) throw new NotFoundException({ code: "NOT_FOUND", message: `run ${runId} not found` });
      if (run.status !== "failed" && run.status !== "dead") {
        throw new DomainError("only failed or dead runs can be retried", "RUN_NOT_RETRYABLE");
      }

      await this.audit.log(db, tenantId, {
        entityType: "task",
        entityId: run.id,
        action: "automation.run_retried",
        reason: `tentativo ${run.attempts + 1} su run in stato ${run.status}`,
        actorId
      });

      const retried = await this.retryRunRow(db, tenantId, actorId, run);
      const [dto] = await this.withNames(db, [retried]);
      return dto!;
    });
  }

  /**
   * Automatic retries of the runs whose backoff expired (called by the
   * scheduler). Paused tenants are skipped, not failed.
   */
  async retryDue(tenantId: string): Promise<AutomationRetryTick> {
    const tick: AutomationRetryTick = { attempted: 0, executed: 0, failed: 0, dead: 0 };
    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      const [settings] = await db.select().from(schema.automationSettings).where(eq(schema.automationSettings.tenantId, tenantId));
      if (settings?.paused) return tick;

      const due = await db
        .select()
        .from(schema.automationRuns)
        .where(
          and(
            eq(schema.automationRuns.status, "failed"),
            lte(schema.automationRuns.nextAttemptAt, new Date()),
            sql`${schema.automationRuns.attempts} < ${AUTOMATION_MAX_ATTEMPTS}`
          )
        )
        .orderBy(asc(schema.automationRuns.nextAttemptAt))
        .limit(MAX_DUE_RUNS_PER_TICK)
        .for("update", { skipLocked: true });

      for (const run of due) {
        tick.attempted += 1;
        const result = await this.retryRunRow(db, tenantId, undefined, run);
        if (result.status === "executed") tick.executed += 1;
        else if (result.status === "dead") tick.dead += 1;
        else tick.failed += 1;
      }
      return tick;
    });
  }

  /**
   * FR-23-03: materialize the relative-date triggers due on the property
   * business date (DEC-05). For every enabled date rule the live reservations
   * whose anchor date plus offset equals the business date produce one synthetic
   * cause in the outbox; the deterministic aggregate id makes a second pass on
   * the same day a no-op. Moving a reservation moves its due date, so the old
   * timer simply never matches again; an already materialized cause is
   * cancelled at dispatch time by `checkDateTrigger`.
   */
  async materializeDue(tenantId: string, businessDateOverride?: string): Promise<DateTriggerMaterialization> {
    const tenant = await this.tenantDb.withAdmin(async (db) => {
      const [row] = await db
        .select({ businessDate: schema.tenants.businessDate, timezone: schema.tenants.timezone })
        .from(schema.tenants)
        .where(eq(schema.tenants.id, tenantId))
        .limit(1);
      return row;
    });
    if (!tenant) throw new NotFoundException({ code: "NOT_FOUND", message: `tenant ${tenantId} not found` });
    const businessDate = businessDateOverride ?? tenant.businessDate;

    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      const [settings] = await db.select().from(schema.automationSettings).where(eq(schema.automationSettings.tenantId, tenantId));
      if (settings?.paused) return { rules: 0, eventsCreated: 0 };

      const rules = await db
        .select()
        .from(schema.automationRules)
        .where(and(eq(schema.automationRules.triggerKind, "date_relative"), eq(schema.automationRules.enabled, true)));
      if (rules.length === 0) return { rules: 0, eventsCreated: 0 };

      const pairs = new Map<string, { anchor: "arrival" | "departure"; offsetDays: number }>();
      for (const rule of rules) {
        if (!rule.anchor || rule.offsetDays === null) continue;
        pairs.set(`${rule.anchor}:${rule.offsetDays}`, { anchor: rule.anchor, offsetDays: rule.offsetDays });
      }

      let eventsCreated = 0;
      for (const pair of pairs.values()) {
        const anchorColumn = pair.anchor === "arrival" ? schema.reservations.checkIn : schema.reservations.checkOut;
        const due = await db
          .select({
            id: schema.reservations.id,
            roomId: schema.reservations.roomId,
            checkIn: schema.reservations.checkIn,
            checkOut: schema.reservations.checkOut
          })
          .from(schema.reservations)
          .where(and(inArray(schema.reservations.state, LIVE_RESERVATION_STATES), sql`${anchorColumn} + ${pair.offsetDays}::int = ${businessDate}::date`));

        for (const reservation of due) {
          const anchorDate = pair.anchor === "arrival" ? reservation.checkIn : reservation.checkOut;
          const dueDate = relativeTriggerDueDate(anchorDate, pair.offsetDays);
          const aggregateId = dateTriggerAggregateId(reservation.id, pair.anchor, dueDate);
          const inserted = await db
            .insert(schema.outbox)
            .values({
              tenantId,
              eventType: DATE_TRIGGER_EVENT,
              aggregateId,
              version: 1,
              payload: {
                reservationId: reservation.id,
                roomId: reservation.roomId,
                anchor: pair.anchor,
                anchorDate,
                offsetDays: pair.offsetDays,
                dueDate
              }
            })
            .onConflictDoNothing()
            .returning({ id: schema.outbox.id });
          if (inserted.length > 0) eventsCreated += 1;
        }
      }
      return { rules: rules.length, eventsCreated };
    });
  }

  /**
   * Worker entry point: materialize the due relative triggers and dispatch only
   * those synthetic causes. Event-rule draining is a separate step
   * (`runEventDrain`) so a date tick can never touch unrelated pending events.
   * A paused tenant is skipped without writes.
   */
  async runDateTriggers(tenantId: string): Promise<DateTriggerTick> {
    const tick: DateTriggerTick = { rules: 0, eventsCreated: 0, executed: 0, skipped: 0, failed: 0 };
    const materialized = await this.materializeDue(tenantId);
    tick.rules = materialized.rules;
    tick.eventsCreated = materialized.eventsCreated;
    try {
      const result = await this.dispatch(tenantId, undefined, undefined, { eventTypes: [DATE_TRIGGER_EVENT] });
      tick.executed = result.executed;
      tick.skipped = result.skipped;
      tick.failed = result.failed;
    } catch (error) {
      if (error instanceof DomainError && error.code === "AUTOMATION_PAUSED") return tick;
      throw error;
    }
    return tick;
  }

  /**
   * FR-23-01: worker entry point for event rules. Drains the pending outbox
   * events through the same `dispatch` path the operator console uses, so the
   * ledger (one run per rule and cause), the daily budget, the kill switch and
   * the audit stay in one place. A tenant in pause is skipped without writes:
   * the causes stay pending and are drained when the switch is released.
   */
  async runEventDrain(tenantId: string): Promise<EventDrainTick> {
    const tick: EventDrainTick = { processedEvents: 0, executed: 0, skipped: 0, failed: 0 };
    try {
      const result = await this.dispatch(tenantId, undefined);
      tick.processedEvents = result.processedEvents;
      tick.executed = result.executed;
      tick.skipped = result.skipped;
      tick.failed = result.failed;
    } catch (error) {
      if (error instanceof DomainError && error.code === "AUTOMATION_PAUSED") return tick;
      throw error;
    }
    return tick;
  }

  /**
   * Validity of a materialized relative-date cause: the reservation must still
   * be live and its current anchor date must still produce the due date that
   * created the cause. Otherwise the execution is cancelled (FR-23-03).
   */
  private async checkDateTrigger(
    db: Db,
    rule: schema.AutomationRuleRow,
    event: schema.OutboxRow
  ): Promise<{ valid: boolean; reason: string; roomId?: string }> {
    const payload = (event.payload ?? {}) as { reservationId?: unknown; anchorDate?: unknown; dueDate?: unknown };
    if (typeof payload.reservationId !== "string" || typeof payload.anchorDate !== "string" || typeof payload.dueDate !== "string") {
      return { valid: false, reason: "causa relativa senza dati di riferimento" };
    }
    const [reservation] = await db
      .select({
        id: schema.reservations.id,
        roomId: schema.reservations.roomId,
        state: schema.reservations.state,
        checkIn: schema.reservations.checkIn,
        checkOut: schema.reservations.checkOut
      })
      .from(schema.reservations)
      .where(eq(schema.reservations.id, payload.reservationId))
      .limit(1);
    if (!reservation) return { valid: false, reason: "prenotazione non trovata" };

    const anchor = rule.anchor ?? "arrival";
    const anchorDate = anchor === "arrival" ? reservation.checkIn : reservation.checkOut;
    const valid = relativeTriggerStillValid({
      state: reservation.state,
      anchorDate,
      offsetDays: rule.offsetDays ?? 0,
      dueDate: payload.dueDate
    });
    if (valid) return { valid: true, reason: "", roomId: reservation.roomId };
    const live = reservation.state === "confirmed" || reservation.state === "provisional";
    return {
      valid: false,
      reason: live ? "data soggiorno cambiata" : `prenotazione in stato ${reservation.state}`
    };
  }

  /** One more attempt for an existing run, from its checkpoint. */
  private async retryRunRow(
    db: Db,
    tenantId: string,
    actorId: string | undefined,
    run: schema.AutomationRunRow
  ): Promise<schema.AutomationRunRow> {
    if (run.taskId) {
      // Checkpoint: the effect exists already, only the ledger catches up.
      const [done] = await db
        .update(schema.automationRuns)
        .set({
          status: "executed",
          detail: "ripresa da checkpoint: task già creato, nessun nuovo effetto",
          nextAttemptAt: null,
          lastError: null
        })
        .where(eq(schema.automationRuns.id, run.id))
        .returning();
      return done ?? run;
    }

    const [rule] = await db.select().from(schema.automationRules).where(eq(schema.automationRules.id, run.ruleId));
    const [event] = await db.select().from(schema.outbox).where(eq(schema.outbox.id, run.eventId));
    if (!rule || !event) {
      const message = !event ? "evento di origine non trovato" : "regola non trovata";
      const [dead] = await db
        .update(schema.automationRuns)
        .set({ status: "dead", detail: message, lastError: message, nextAttemptAt: null })
        .where(eq(schema.automationRuns.id, run.id))
        .returning();
      return dead ?? run;
    }

    const attempts = run.attempts + 1;
    await db
      .update(schema.automationRuns)
      .set({ attempts, nextAttemptAt: null })
      .where(eq(schema.automationRuns.id, run.id));
    return this.performAction(db, tenantId, actorId, rule, event, { ...run, attempts });
  }

  private async executeRule(
    db: Db,
    tenantId: string,
    actorId: string | undefined,
    rule: schema.AutomationRuleRow,
    eventRow: schema.OutboxRow,
    budget: BudgetWindow | null
  ): Promise<schema.AutomationRunRow | null> {
    let event = eventRow;
    // Relative-date causes carry a synthetic outbox aggregate id (idempotency key);
    // the run itself points at the reservation so an operator can trace the cause.
    const payloadReservation = (event.payload as { reservationId?: unknown } | null)?.reservationId;
    const runAggregateId =
      rule.triggerKind === "date_relative" && typeof payloadReservation === "string" ? payloadReservation : event.aggregateId;
    const [run] = await db
      .insert(schema.automationRuns)
      .values({
        tenantId,
        ruleId: rule.id,
        ruleVersion: rule.version,
        eventId: event.id,
        eventType: event.eventType,
        aggregateId: runAggregateId,
        status: "skipped",
        detail: "in valutazione",
        attempts: 1
      })
      .onConflictDoNothing()
      .returning();
    if (!run) return null; // same cause already executed for this rule

    if (rule.triggerKind === "date_relative") {
      const check = await this.checkDateTrigger(db, rule, event);
      if (!check.valid) {
        const [cancelled] = await db
          .update(schema.automationRuns)
          .set({ status: "skipped", detail: `esecuzione annullata: ${check.reason}`, nextAttemptAt: null })
          .where(eq(schema.automationRuns.id, run.id))
          .returning();
        await this.audit.log(db, tenantId, {
          entityType: "task",
          entityId: run.id,
          action: "automation.trigger_cancelled",
          reason: check.reason,
          actorId
        });
        return cancelled ?? null;
      }
      // The task must land on the room the reservation occupies now, not on the one snapshotted at materialization.
      if (check.roomId && check.roomId !== (event.payload as { roomId?: unknown } | null)?.roomId) {
        event = { ...event, payload: { ...(event.payload as Record<string, unknown>), roomId: check.roomId } };
      }
    }

    // FR-23-09: daily action budget / anti-loop. The rule stops acting once it
    // reached its budget for the property business day; the cause is recorded
    // as skipped with the reason so the operator can see why nothing happened.
    if (rule.maxRunsPerDay !== null && budget) {
      const actionsToday = await this.countActionsToday(db, rule.id, budget);
      if (actionBudgetExhausted(actionsToday, rule.maxRunsPerDay)) {
        const detail = `budget giornaliero esaurito: ${actionsToday}/${rule.maxRunsPerDay} azioni per questa regola`;
        const [budgetRun] = await db
          .update(schema.automationRuns)
          .set({ status: "skipped", detail, nextAttemptAt: null })
          .where(eq(schema.automationRuns.id, run.id))
          .returning();
        await this.audit.log(db, tenantId, {
          entityType: "task",
          entityId: run.id,
          action: "automation.budget_exhausted",
          reason: detail,
          actorId
        });
        return budgetRun ?? null;
      }
    }

    const roomId = (event.payload as { roomId?: unknown } | null)?.roomId;
    if (typeof roomId !== "string") {
      const [skippedRun] = await db
        .update(schema.automationRuns)
        .set({ status: "skipped", detail: "evento senza camera: nessuna azione applicata" })
        .where(eq(schema.automationRuns.id, run.id))
        .returning();
      return skippedRun ?? null;
    }

    return this.performAction(db, tenantId, actorId, rule, event, run);
  }

  /**
   * The single allowed action: create an operational task. Runs under a
   * savepoint so a failed statement never poisons the dispatch transaction and
   * the failure itself can be recorded (FR-23-08).
   */
  private async performAction(
    db: Db,
    tenantId: string,
    actorId: string | undefined,
    rule: schema.AutomationRuleRow,
    event: schema.OutboxRow,
    run: schema.AutomationRunRow
  ): Promise<schema.AutomationRunRow> {
    const roomId = (event.payload as { roomId?: unknown } | null)?.roomId;
    if (typeof roomId !== "string") {
      const [skippedRun] = await db
        .update(schema.automationRuns)
        .set({ status: "skipped", detail: "evento senza camera: nessuna azione applicata", nextAttemptAt: null })
        .where(eq(schema.automationRuns.id, run.id))
        .returning();
      return skippedRun ?? run;
    }

    await db.execute(sql`savepoint automation_action`);
    try {
      const [task] = await db
        .insert(schema.tasks)
        .values({
          tenantId,
          roomId,
          taskType: rule.taskType,
          title: rule.title,
          origin: "manual",
          notes: `Automazione: ${rule.name} v${rule.version} (evento ${event.eventType})`
        })
        .returning();
      if (!task) throw new Error("task insert returned no row");
      await db.execute(sql`release savepoint automation_action`);

      const [executedRun] = await db
        .update(schema.automationRuns)
        .set({
          status: "executed",
          detail: `task ${task.title} creato`,
          taskId: task.id,
          nextAttemptAt: null,
          lastError: null
        })
        .where(eq(schema.automationRuns.id, run.id))
        .returning();

      await this.audit.log(db, tenantId, {
        entityType: "task",
        entityId: task.id,
        action: "automation.task_created",
        reason: `${rule.name} v${rule.version} su ${event.eventType}`,
        actorId
      });
      return executedRun ?? run;
    } catch (error) {
      const message = error instanceof Error ? error.message : "errore sconosciuto";
      await db.execute(sql`rollback to savepoint automation_action`);
      const exhausted = run.attempts >= AUTOMATION_MAX_ATTEMPTS;
      const nextAttemptAt = exhausted ? null : new Date(Date.now() + automationBackoffMs(run.attempts));
      const [failedRun] = await db
        .update(schema.automationRuns)
        .set({
          status: exhausted ? "dead" : "failed",
          detail: exhausted ? `tentativi esauriti (${run.attempts}): ${message}` : `tentativo ${run.attempts} fallito: ${message}`,
          lastError: message,
          nextAttemptAt
        })
        .where(eq(schema.automationRuns.id, run.id))
        .returning();

      await this.audit.log(db, tenantId, {
        entityType: "task",
        entityId: run.id,
        action: exhausted ? "automation.run_dead" : "automation.run_failed",
        reason: message,
        actorId
      });
      return failedRun ?? run;
    }
  }

  /** Property business date/timezone that bounds the daily action budget (DEC-05). */
  private async budgetWindow(tenantId: string): Promise<BudgetWindow> {
    return this.tenantDb.withAdmin(async (db) => {
      const [row] = await db
        .select({ businessDate: schema.tenants.businessDate, timezone: schema.tenants.timezone })
        .from(schema.tenants)
        .where(eq(schema.tenants.id, tenantId))
        .limit(1);
      if (!row) throw new NotFoundException({ code: "NOT_FOUND", message: `tenant ${tenantId} not found` });
      return row;
    });
  }

  /** Actions performed today (property business date) by this rule: runs that attempted an action. */
  private async countActionsToday(db: Db, ruleId: string, window: BudgetWindow): Promise<number> {
    const [row] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(schema.automationRuns)
      .where(
        and(
          eq(schema.automationRuns.ruleId, ruleId),
          inArray(schema.automationRuns.status, ["executed", "failed", "dead"]),
          sql`(${schema.automationRuns.createdAt} at time zone ${window.timezone})::date = ${window.businessDate}::date`
        )
      );
    return row?.count ?? 0;
  }

  private async withNames(db: Db, rows: schema.AutomationRunRow[]): Promise<AutomationRunDto[]> {
    if (rows.length === 0) return [];
    const ruleIds = [...new Set(rows.map((r) => r.ruleId))];
    const ruleRows = await db
      .select({ id: schema.automationRules.id, name: schema.automationRules.name })
      .from(schema.automationRules)
      .where(inArray(schema.automationRules.id, ruleIds));
    const names = new Map(ruleRows.map((r) => [r.id, r.name]));
    return rows.map((row) => ({
      id: row.id,
      ruleId: row.ruleId,
      ruleName: names.get(row.ruleId) ?? "",
      ruleVersion: row.ruleVersion,
      eventId: row.eventId,
      eventType: row.eventType,
      aggregateId: row.aggregateId,
      status: row.status,
      detail: row.detail,
      taskId: row.taskId,
      attempts: row.attempts,
      nextAttemptAt: row.nextAttemptAt ? row.nextAttemptAt.toISOString() : null,
      lastError: row.lastError,
      createdAt: row.createdAt.toISOString()
    }));
  }
}
