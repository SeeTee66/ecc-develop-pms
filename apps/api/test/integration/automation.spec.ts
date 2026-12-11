/**
 * Deterministic automation (T4.1, FR-23-01/07/09): event rules create tasks,
 * once per cause, only when enabled and not paused. Simulation writes nothing.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { bootApp, shutdownApp, type TestApp } from "./app";
import { ApiClient, isoDateFromNow } from "./index";

describe("automation engine (T4.1)", () => {
  let testApp: TestApp;
  let admin: ApiClient;
  let other: ApiClient;
  let roomId: string;
  let ruleId: string;

  beforeAll(async () => {
    testApp = await bootApp();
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
});
