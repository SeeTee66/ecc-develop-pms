import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import { and, asc, desc, eq, inArray, isNull, lte, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import * as schema from "../db/schema";
import { TENANT_DB, TenantDb } from "../db/tenant-db";
import { DomainError } from "@resmart/domain";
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
    taskType: row.taskType,
    title: row.title,
    enabled: row.enabled,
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
          eventType: body.eventType.trim(),
          taskType: body.taskType,
          title: body.title.trim(),
          enabled: true,
          createdBy: actorId ?? null
        })
        .returning();
      if (!row) throw new DomainError("INTERNAL", "rule insert returned no row");

      await this.audit.log(db, tenantId, {
        entityType: "task",
        entityId: row.id,
        action: "automation.rule_created",
        reason: `${row.name} on ${row.eventType}`,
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
  async dispatch(tenantId: string, actorId: string | undefined, eventId?: number): Promise<AutomationDispatchResultDto> {
    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      const [settings] = await db.select().from(schema.automationSettings).where(eq(schema.automationSettings.tenantId, tenantId));
      if (settings?.paused) throw new DomainError("automation is paused: resume before dispatching", "AUTOMATION_PAUSED");

      const events = eventId
        ? await db.select().from(schema.outbox).where(eq(schema.outbox.id, eventId)).limit(1)
        : await db
            .select()
            .from(schema.outbox)
            .where(isNull(schema.outbox.publishedAt))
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

      const runs: schema.AutomationRunRow[] = [];
      let executed = 0;
      let skipped = 0;
      let failed = 0;

      for (const event of events) {
        for (const rule of rules.filter((r) => r.eventType === event.eventType)) {
          const run = await this.executeRule(db, tenantId, actorId, rule, event);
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
    event: schema.OutboxRow
  ): Promise<schema.AutomationRunRow | null> {
    const [run] = await db
      .insert(schema.automationRuns)
      .values({
        tenantId,
        ruleId: rule.id,
        ruleVersion: rule.version,
        eventId: event.id,
        eventType: event.eventType,
        aggregateId: event.aggregateId,
        status: "skipped",
        detail: "in valutazione",
        attempts: 1
      })
      .onConflictDoNothing()
      .returning();
    if (!run) return null; // same cause already executed for this rule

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
