/**
 * Automatic drain of event-rule causes (T4.7, FR-23-01): the automation worker
 * picks up pending outbox events that match an enabled event rule, so a rule
 * no longer needs an operator to press "Elabora eventi". The path is the same
 * `dispatch` used by the console, therefore the ledger stays idempotent, the
 * kill switch pauses it and a disabled rule is never drained.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AutomationRetryScheduler } from "../../src/automation/automation-retry-scheduler";

import { bootApp, shutdownApp, type TestApp } from "./app";
import { ApiClient, isoDateFromNow } from "./index";

describe("automation automatic event drain (T4.7, FR-23-01)", () => {
  let testApp: TestApp;
  let admin: ApiClient;
  let roomId: string;
  let ruleId: string;
  let scheduler: AutomationRetryScheduler;

  const TITLE = "Prepara arrivo automatico";

  async function tasksWithTitle(): Promise<number> {
    const tasks = await admin.listTasks();
    return tasks.data.filter((t) => t.title === TITLE).length;
  }

  beforeAll(async () => {
    testApp = await bootApp();
    scheduler = testApp.app.get(AutomationRetryScheduler);
    admin = new ApiClient(testApp.baseUrl);
    const tenant = await admin.createTenant({
      name: "Hotel Drenaggio Eventi",
      timezone: "Europe/Rome",
      adminEmail: "event-drain@e2e.test",
      adminPassword: "supersecret1",
      adminName: "Drain Admin"
    });
    admin.setToken(tenant.data.token);
    roomId = (await admin.createRoom({ name: "Camera Drenaggio", baseRate: { amount: 9000, currency: "EUR" } })).data.id;
  }, 240_000);

  afterAll(async () => {
    await shutdownApp(testApp);
  }, 120_000);

  it("drains a pending event cause on the worker tick without the operator button", async () => {
    const rule = await admin.createAutomationRule({
      name: "Arrivo automatico",
      eventType: "reservation.created",
      taskType: "inspection",
      title: TITLE
    });
    expect(rule.status).toBe(201);
    ruleId = rule.data.id;

    const reservation = await admin.createReservation({
      roomId,
      guestName: "Ospite Drenato",
      checkIn: isoDateFromNow(40),
      checkOut: isoDateFromNow(41)
    });
    expect(reservation.status).toBe(201);

    // The cause is pending and nothing ran yet: no dispatch was requested.
    const pending = (await admin.listAutomationEvents()).data.find(
      (e) => e.eventType === "reservation.created" && e.aggregateId === reservation.data.id
    );
    expect(pending).toBeTruthy();
    expect(pending!.publishedAt).toBeNull();
    expect((await admin.listAutomationRuns(ruleId)).data).toHaveLength(0);
    expect(await tasksWithTitle()).toBe(0);

    const tick = await scheduler.runOnce();
    expect(tick.eventTenants).toBeGreaterThanOrEqual(1);
    expect(tick.eventExecuted).toBe(1);
    expect(await tasksWithTitle()).toBe(1);

    const runs = (await admin.listAutomationRuns(ruleId)).data;
    expect(runs).toHaveLength(1);
    expect(runs[0]!.status).toBe("executed");
    expect(runs[0]!.taskId).toBeTruthy();

    const afterDrain = (await admin.listAutomationEvents()).data.find((e) => e.id === pending!.id);
    expect(afterDrain!.publishedAt).toBeTruthy();

    // A second tick finds no pending cause: one cause, one effect.
    const again = await scheduler.runOnce();
    expect(again.eventEvents).toBe(0);
    expect(again.eventExecuted).toBe(0);
    expect(await tasksWithTitle()).toBe(1);
    expect((await admin.listAutomationRuns(ruleId)).data).toHaveLength(1);
  });

  it("leaves the cause pending while the tenant is paused and drains it after resume", async () => {
    const reservation = await admin.createReservation({
      roomId,
      guestName: "Ospite In Pausa",
      checkIn: isoDateFromNow(42),
      checkOut: isoDateFromNow(43)
    });
    expect(reservation.status).toBe(201);

    await admin.setAutomationPaused(true);
    const paused = await scheduler.runOnce();
    expect(paused.eventExecuted).toBe(0);
    expect(paused.eventEvents).toBe(0);
    expect(await tasksWithTitle()).toBe(1);
    const stillPending = (await admin.listAutomationEvents()).data.find(
      (e) => e.eventType === "reservation.created" && e.aggregateId === reservation.data.id
    );
    expect(stillPending!.publishedAt).toBeNull();

    await admin.setAutomationPaused(false);
    const resumed = await scheduler.runOnce();
    expect(resumed.eventExecuted).toBe(1);
    expect(await tasksWithTitle()).toBe(2);
    expect((await admin.listAutomationRuns(ruleId)).data).toHaveLength(2);
  });

  it("does not touch causes whose rule is disabled", async () => {
    await admin.updateAutomationRule(ruleId, false);
    const reservation = await admin.createReservation({
      roomId,
      guestName: "Ospite Regola Spenta",
      checkIn: isoDateFromNow(44),
      checkOut: isoDateFromNow(45)
    });
    expect(reservation.status).toBe(201);

    const tick = await scheduler.runOnce();
    expect(tick.eventExecuted).toBe(0);
    expect(tick.eventSkipped).toBe(0);
    expect(tick.eventFailed).toBe(0);
    expect(await tasksWithTitle()).toBe(2);
    expect((await admin.listAutomationRuns(ruleId)).data).toHaveLength(2);

    const pending = (await admin.listAutomationEvents()).data.find(
      (e) => e.eventType === "reservation.created" && e.aggregateId === reservation.data.id
    );
    expect(pending!.publishedAt).toBeNull();
  });
});
