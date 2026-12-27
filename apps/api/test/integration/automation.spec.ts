/**
 * Deterministic automation (T4.1, FR-23-01/07/09): event rules create tasks,
 * once per cause, only when enabled and not paused. Simulation writes nothing.
 */
import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PG_POOL } from "../../src/db/db.module";
import { AutomationRetryScheduler } from "../../src/automation/automation-retry-scheduler";

import { bootApp, shutdownApp, type TestApp } from "./app";
import { ApiClient, isoDateFromNow } from "./index";

describe("automation engine (T4.1)", () => {
  let testApp: TestApp;
  let admin: ApiClient;
  let other: ApiClient;
  let roomId: string;
  let ruleId: string;
  let pool: Pool;
  let tenantId: string;

  beforeAll(async () => {
    testApp = await bootApp();
    pool = testApp.app.get<Pool>(PG_POOL);
    admin = new ApiClient(testApp.baseUrl);
    const tenant = await admin.createTenant({
      name: "Hotel Automazione",
      timezone: "Europe/Rome",
      adminEmail: "automation@e2e.test",
      adminPassword: "supersecret1",
      adminName: "Automation Admin"
    });
    admin.setToken(tenant.data.token);
    roomId = (await admin.createRoom({ name: "Camera Automazione", baseRate: { amount: 9000, currency: "EUR" } })).data.id;
    const tenantRow = await pool.query("select id from tenants where name = $1", ["Hotel Automazione"]);
    tenantId = (tenantRow.rows[0] as { id: string }).id;

    other = new ApiClient(testApp.baseUrl);
    const t2 = await other.createTenant({
      name: "Hotel Automazione B",
      timezone: "Europe/Rome",
      adminEmail: "automation-b@e2e.test",
      adminPassword: "supersecret1",
      adminName: "B Admin"
    });
    other.setToken(t2.data.token);
  }, 240_000);

  afterAll(async () => {
    await shutdownApp(testApp);
  }, 120_000);

  it("creates a rule and refuses a duplicate name", async () => {
    const rule = await admin.createAutomationRule({
      name: "Prepara arrivo",
      eventType: "reservation.created",
      taskType: "inspection",
      title: "Camera da preparare per arrivo"
    });
    expect(rule.status).toBe(201);
    expect(rule.data.enabled).toBe(true);
    expect(rule.data.version).toBe(1);
    ruleId = rule.data.id;

    const duplicate = await admin.createAutomationRule({
      name: "prepara arrivo",
      eventType: "reservation.created",
      taskType: "inspection",
      title: "Duplicata"
    });
    expect(duplicate.status).toBe(409);
    expect(ApiClient.errorOf(duplicate).code).toBe("RULE_EXISTS");
  });

  it("simulates without writing anything", async () => {
    const reservation = await admin.createReservation({ roomId, guestName: "Ospite Auto", checkIn: isoDateFromNow(30), checkOut: isoDateFromNow(31) });
    const events = await admin.listAutomationEvents();
    const event = events.data.find((e) => e.eventType === "reservation.created" && e.aggregateId === reservation.data.id);
    expect(event).toBeTruthy();

    const simulation = await admin.simulateAutomation(ruleId, event!.id);
    expect(simulation.status).toBe(201);
    expect(simulation.data.wouldRun).toBe(true);
    expect(simulation.data.taskTitle).toBe("Camera da preparare per arrivo");

    const tasks = await admin.listTasks();
    expect(tasks.data).toHaveLength(0);
  });

  it("executes once per cause and records the run", async () => {
    const events = await admin.listAutomationEvents();
    const event = events.data.find((e) => e.eventType === "reservation.created")!;

    const first = await admin.dispatchAutomation(event.id);
    expect(first.status).toBe(201);
    expect(first.data.executed).toBe(1);
    expect(first.data.runs).toHaveLength(1);
    expect(first.data.runs[0]!.status).toBe("executed");
    expect(first.data.runs[0]!.taskId).toBeTruthy();

    const tasks = await admin.listTasks();
    expect(tasks.data).toHaveLength(1);
    expect(tasks.data[0]!.title).toBe("Camera da preparare per arrivo");

    const replay = await admin.dispatchAutomation(event.id);
    expect(replay.data.executed).toBe(0);
    expect((await admin.listTasks()).data).toHaveLength(1);

    const runs = await admin.listAutomationRuns(ruleId);
    expect(runs.data).toHaveLength(1);
    expect(runs.data[0]!.eventId).toBe(event.id);
  });

  it("stops new executions with the kill switch and when the rule is disabled", async () => {
    const paused = await admin.setAutomationPaused(true);
    expect(paused.data.paused).toBe(true);

    const blocked = await admin.dispatchAutomation();
    expect(blocked.status).toBe(409);
    expect(ApiClient.errorOf(blocked).code).toBe("AUTOMATION_PAUSED");

    await admin.setAutomationPaused(false);
    await admin.updateAutomationRule(ruleId, false);

    const reservation = await admin.createReservation({ roomId, guestName: "Ospite Disabilitato", checkIn: isoDateFromNow(32), checkOut: isoDateFromNow(33) });
    expect(reservation.status).toBe(201);

    const dispatched = await admin.dispatchAutomation();
    expect(dispatched.status).toBe(201);
    expect(dispatched.data.executed).toBe(0);
    expect((await admin.listTasks()).data).toHaveLength(1);
  });

  it("keeps rules and runs apart per tenant", async () => {
    expect((await other.listAutomationRules()).data).toEqual([]);
    const dispatch = await other.dispatchAutomation();
    expect(dispatch.status).toBe(201);
    expect(dispatch.data.processedEvents).toBe(0);
    expect((await other.listAutomationRuns()).data).toEqual([]);
  });

  // ── FR-23-08: retry con backoff, coda errori, ripresa da checkpoint ──

  async function seedEvent(pool: Pool, tenantId: string, payload: Record<string, unknown>): Promise<number> {
    const aggregateId = randomUUID();
    const res = await pool.query(
      "insert into outbox (tenant_id, event_type, aggregate_id, version, payload) values ($1, 'reservation.created', $2, 1, $3::jsonb) returning id",
      [tenantId, aggregateId, JSON.stringify(payload)]
    );
    return Number((res.rows[0] as { id: string }).id);
  }

  it("records a failed run with attempts and backoff, without creating a task", async () => {
    await admin.updateAutomationRule(ruleId, true);
    const tasksBefore = (await admin.listTasks()).data.length;
    const eventId = await seedEvent(pool, tenantId, { roomId: randomUUID() });

    const dispatched = await admin.dispatchAutomation(eventId);
    expect(dispatched.status).toBe(201);
    expect(dispatched.data.failed).toBe(1);
    const run = dispatched.data.runs[0]!;
    expect(run.status).toBe("failed");
    expect(run.attempts).toBe(1);
    expect(run.taskId).toBeNull();
    expect(run.lastError).toBeTruthy();
    expect(run.nextAttemptAt).toBeTruthy();
    expect(new Date(run.nextAttemptAt!).getTime()).toBeGreaterThan(Date.now());
    expect((await admin.listTasks()).data).toHaveLength(tasksBefore);

    const queue = await admin.listAutomationRuns(undefined, "failed");
    expect(queue.status).toBe(200);
    expect(queue.data.map((r) => r.id)).toContain(run.id);
    expect(queue.data.every((r) => r.status === "failed")).toBe(true);

    const badFilter = await admin.listAutomationRuns(undefined, "boh");
    expect(badFilter.status).toBe(422);
  });

  it("retries explicitly from the failed state and resumes after the cause is fixed", async () => {
    const failed = (await admin.listAutomationRuns(undefined, "failed")).data[0]!;
    const tasksBefore = (await admin.listTasks()).data.length;

    // The cause was a dangling room reference: point the event at a real room.
    await pool.query("update outbox set payload = $1::jsonb where id = $2", [JSON.stringify({ roomId }), failed.eventId]);

    const retried = await admin.retryAutomationRun(failed.id);
    expect(retried.status).toBe(201);
    expect(retried.data.id).toBe(failed.id); // same run: one cause, one effect
    expect(retried.data.status).toBe("executed");
    expect(retried.data.attempts).toBe(2);
    expect(retried.data.taskId).toBeTruthy();
    expect(retried.data.nextAttemptAt).toBeNull();
    expect(retried.data.lastError).toBeNull();
    expect((await admin.listTasks()).data).toHaveLength(tasksBefore + 1);

    const notRetryable = await admin.retryAutomationRun(failed.id);
    expect(notRetryable.status).toBe(409);
    expect(ApiClient.errorOf(notRetryable).code).toBe("RUN_NOT_RETRYABLE");
  });

  it("resumes from the checkpoint without duplicating an existing task", async () => {
    const eventId = await seedEvent(pool, tenantId, { roomId });
    const dispatched = await admin.dispatchAutomation(eventId);
    const executedRun = dispatched.data.runs[0]!;
    expect(executedRun.status).toBe("executed");
    expect(executedRun.taskId).toBeTruthy();

    // Reconstruct the checkpoint state: the task exists, the ledger did not catch up.
    await pool.query(
      "update automation_runs set status = 'failed', detail = 'ledger non aggiornato', next_attempt_at = now() where id = $1",
      [executedRun.id]
    );
    const tasksBefore = (await admin.listTasks()).data.length;

    const resumed = await admin.retryAutomationRun(executedRun.id);
    expect(resumed.status).toBe(201);
    expect(resumed.data.status).toBe("executed");
    expect(resumed.data.taskId).toBe(executedRun.taskId);
    expect(resumed.data.detail).toContain("checkpoint");
    expect((await admin.listTasks()).data).toHaveLength(tasksBefore);
  });

  it("moves a run to the error queue after the last attempt and lets an operator retry it", async () => {
    const eventId = await seedEvent(pool, tenantId, { roomId: randomUUID() });
    const dispatched = await admin.dispatchAutomation(eventId);
    const runId = dispatched.data.runs[0]!.id;

    const second = await admin.retryAutomationRun(runId);
    expect(second.data.status).toBe("failed");
    expect(second.data.attempts).toBe(2);

    const third = await admin.retryAutomationRun(runId);
    expect(third.data.status).toBe("dead");
    expect(third.data.attempts).toBe(3);
    expect(third.data.nextAttemptAt).toBeNull();
    expect(third.data.lastError).toBeTruthy();

    const deadQueue = await admin.listAutomationRuns(undefined, "dead");
    expect(deadQueue.data.map((r) => r.id)).toContain(runId);

    // Operator fixes the cause and retries a dead-lettered run explicitly.
    await pool.query("update outbox set payload = $1::jsonb where id = $2", [JSON.stringify({ roomId }), eventId]);
    const override = await admin.retryAutomationRun(runId);
    expect(override.data.status).toBe("executed");
    expect(override.data.attempts).toBe(4);
    expect(override.data.taskId).toBeTruthy();
  });

  it("retries due runs automatically through the scheduler and skips paused tenants", async () => {
    const scheduler = testApp.app.get(AutomationRetryScheduler);
    const eventId = await seedEvent(pool, tenantId, { roomId: randomUUID() });
    const dispatched = await admin.dispatchAutomation(eventId);
    const runId = dispatched.data.runs[0]!.id;

    await pool.query("update outbox set payload = $1::jsonb where id = $2", [JSON.stringify({ roomId }), eventId]);
    // Backoff still open: nothing is due yet.
    const early = await scheduler.runOnce();
    expect(early.attempted).toBe(0);

    await pool.query("update automation_runs set next_attempt_at = now() - interval '1 minute' where id = $1", [runId]);
    const due = await scheduler.runOnce();
    expect(due.attempted).toBe(1);
    expect(due.executed).toBe(1);
    const runs = await admin.listAutomationRuns(undefined, "executed");
    expect(runs.data.map((r) => r.id)).toContain(runId);

    // Kill switch: a paused tenant gets no automatic retry.
    const pausedEvent = await seedEvent(pool, tenantId, { roomId: randomUUID() });
    const pausedRun = (await admin.dispatchAutomation(pausedEvent)).data.runs[0]!;
    expect(pausedRun.status).toBe("failed");
    await pool.query("update automation_runs set next_attempt_at = now() - interval '1 minute' where id = $1", [pausedRun.id]);
    await admin.setAutomationPaused(true);
    await scheduler.runOnce();
    const afterPause = (await admin.listAutomationRuns()).data.find((r) => r.id === pausedRun.id)!;
    expect(afterPause.status).toBe("failed");
    expect(afterPause.attempts).toBe(1);

    // Manual retry is refused while paused.
    const blocked = await admin.retryAutomationRun(pausedRun.id);
    expect(blocked.status).toBe(409);
    expect(ApiClient.errorOf(blocked).code).toBe("AUTOMATION_PAUSED");
    await admin.setAutomationPaused(false);
  });

  it("refuses to retry another tenant's run and keeps the queue isolated", async () => {
    const deadRun = (await admin.listAutomationRuns(undefined, "failed")).data[0]!;
    const foreign = await other.retryAutomationRun(deadRun.id);
    expect([404]).toContain(foreign.status);
    expect((await other.listAutomationRuns(undefined, "failed")).data).toEqual([]);
  });

});
