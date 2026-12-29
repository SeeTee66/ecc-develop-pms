/**
 * Automation daily action budget (T4.6, FR-23-09): a rule with `maxRunsPerDay`
 * performs at most that many actions in the property business day; further
 * causes are recorded as skipped with an explicit reason until the next
 * business date. Retries of an existing run are not new actions.
 */
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PG_POOL } from "../../src/db/db.module";
import { bootApp, shutdownApp, type TestApp } from "./app";
import { ApiClient, isoDateFromNow } from "./index";

describe("automation daily action budget (T4.6)", () => {
  let testApp: TestApp;
  let admin: ApiClient;
  let roomId: string;
  let ruleId: string;
  let pool: Pool;
  let tenantId: string;

  beforeAll(async () => {
    testApp = await bootApp();
    pool = testApp.app.get<Pool>(PG_POOL);
    admin = new ApiClient(testApp.baseUrl);
    const tenant = await admin.createTenant({
      name: "Hotel Budget Automazione",
      timezone: "Europe/Rome",
      adminEmail: "automation-budget@e2e.test",
      adminPassword: "supersecret1",
      adminName: "Budget Admin"
    });
    admin.setToken(tenant.data.token);
    roomId = (await admin.createRoom({ name: "Camera Budget", baseRate: { amount: 9000, currency: "EUR" } })).data.id;
    const tenantRow = await pool.query("select id from tenants where name = $1", ["Hotel Budget Automazione"]);
    tenantId = (tenantRow.rows[0] as { id: string }).id;
  }, 240_000);

  afterAll(async () => {
    await shutdownApp(testApp);
  }, 120_000);

  it("rejects a budget outside 1..1000 and persists the configured one", async () => {
    const zero = await admin.createAutomationRule({
      name: "Budget zero",
      eventType: "reservation.created",
      taskType: "cleaning",
      title: "Non deve nascere",
      maxRunsPerDay: 0
    });
    expect(zero.status).toBe(422);

    const tooHigh = await admin.createAutomationRule({
      name: "Budget troppo alto",
      eventType: "reservation.created",
      taskType: "cleaning",
      title: "Non deve nascere",
      maxRunsPerDay: 1001
    });
    expect(tooHigh.status).toBe(422);

    const ok = await admin.createAutomationRule({
      name: "Prepara arrivo con budget",
      eventType: "reservation.created",
      taskType: "inspection",
      title: "Camera da preparare (budget)",
      maxRunsPerDay: 2
    });
    expect(ok.status).toBe(201);
    expect(ok.data.maxRunsPerDay).toBe(2);
    ruleId = ok.data.id;
  });

  it("executes up to the daily budget, skips the rest with a reason and reopens the next business date", async () => {
    for (let i = 0; i < 3; i += 1) {
      const created = await admin.createReservation({
        roomId,
        guestName: `Ospite Budget ${i}`,
        checkIn: isoDateFromNow(40 + i),
        checkOut: isoDateFromNow(41 + i)
      });
      expect(created.status).toBe(201);
    }

    const dispatch = await admin.dispatchAutomation();
    expect(dispatch.status).toBe(201);
    expect(dispatch.data.executed).toBe(2);
    const budgetSkipped = dispatch.data.runs.filter(
      (r) => r.ruleId === ruleId && r.status === "skipped" && (r.detail ?? "").includes("budget giornaliero esaurito")
    );
    expect(budgetSkipped).toHaveLength(1);
    expect(budgetSkipped[0]!.detail).toContain("budget giornaliero esaurito: 2/2");

    const tasks = await admin.listTasks();
    expect(tasks.data.filter((t) => t.title === "Camera da preparare (budget)")).toHaveLength(2);

    const runs = await admin.listAutomationRuns(ruleId);
    expect(runs.data).toHaveLength(3);

    // A fourth cause is still inside the exhausted budget: simulation says so without writing.
    const extra = await admin.createReservation({
      roomId,
      guestName: "Ospite Budget Extra",
      checkIn: isoDateFromNow(50),
      checkOut: isoDateFromNow(51)
    });
    const extraEvent = (await admin.listAutomationEvents()).data.find(
      (e) => e.eventType === "reservation.created" && e.aggregateId === extra.data.id
    );
    expect(extraEvent).toBeTruthy();
    const sim = await admin.simulateAutomation(ruleId, extraEvent!.id);
    expect(sim.status).toBe(201);
    expect(sim.data.wouldRun).toBe(false);
    expect(sim.data.reason).toContain("budget giornaliero esaurito");

    // Moving to the next property business date reopens the budget.
    const current = await pool.query("select business_date from tenants where id = $1", [tenantId]);
    const businessDate = (current.rows[0] as { business_date: string }).business_date;
    const next = new Date(`${businessDate}T00:00:00Z`);
    next.setUTCDate(next.getUTCDate() + 1);
    const nextDate = next.toISOString().slice(0, 10);
    await pool.query("update tenants set business_date = $1 where id = $2", [nextDate, tenantId]);

    const after = await admin.dispatchAutomation(extraEvent!.id);
    expect(after.status).toBe(201);
    expect(after.data.executed).toBe(1);
    expect((await admin.listTasks()).data.filter((t) => t.title === "Camera da preparare (budget)")).toHaveLength(3);
  });
});
