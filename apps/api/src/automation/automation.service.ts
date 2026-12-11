import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import * as schema from "../db/schema";
import { TENANT_DB, TenantDb } from "../db/tenant-db";
import { DomainError } from "@resmart/domain";
import type {
  AutomationDispatchResultDto,
  AutomationRuleDto,
  AutomationRunDto,
  AutomationSettingsDto,
  AutomationSimulationDto,
  EventDto,
  CreateAutomationRuleRequest
} from "@resmart/contracts";
import { AuditService } from "../audit/audit.service";

type Db = NodePgDatabase<typeof schema>;
const MAX_EVENTS_PER_DISPATCH = 50;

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

/**
 * Deterministic automation engine (T4.1, FR-23-01/04/07/09, DEC-16).
 *
 * Rules read outbox events and may only create operational tasks. There is no
 * spending, messaging or pricing action, and the same cause can never produce a
 * second effect: a unique run row per (rule, event) is the idempotency key.
 * A tenant-level kill switch stops new executions.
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

  async listRuns(tenantId: string, ruleId?: string): Promise<AutomationRunDto[]> {
    return this.tenantDb.withTenant(tenantId, async (db) => {
      const rows = await db
        .select()
        .from(schema.automationRuns)
        .where(ruleId ? eq(schema.automationRuns.ruleId, ruleId) : undefined)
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
        detail: "in valutazione"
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

      const [executedRun] = await db
        .update(schema.automationRuns)
        .set({ status: "executed", detail: `task ${task.title} creato`, taskId: task.id })
        .where(eq(schema.automationRuns.id, run.id))
        .returning();

      await this.audit.log(db, tenantId, {
        entityType: "task",
        entityId: task.id,
        action: "automation.task_created",
        reason: `${rule.name} v${rule.version} su ${event.eventType}`,
        actorId
      });
      return executedRun ?? null;
    } catch (error) {
      const message = error instanceof Error ? error.message : "errore sconosciuto";
      const [failedRun] = await db
        .update(schema.automationRuns)
        .set({ status: "failed", detail: message })
        .where(eq(schema.automationRuns.id, run.id))
        .returning();
      return failedRun ?? null;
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
      createdAt: row.createdAt.toISOString()
    }));
  }
}
