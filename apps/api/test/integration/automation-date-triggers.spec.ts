/**
 * Relative-date triggers (T4.5, FR-23-03): a rule fires on a calendar day
 * derived from a reservation date, recomputed from the property business date.
 * Re-running the worker is idempotent; moving the reservation moves the timer
 * and cancels the stale execution; cancelled reservations never fire.
 */
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PG_POOL } from "../../src/db/db.module";
import { AutomationRetryScheduler } from "../../src/automation/automation-retry-scheduler";
import { AutomationService } from "../../src/automation/automation.service";
import type { CreateAutomationRuleRequest } from "@resmart/contracts";

import { bootApp, shutdownApp, type TestApp } from "./app";
import { ApiClient } from "./index";

describe("automation relative-date triggers (T4.5, FR-23-03)", () => {
  let testApp: TestApp;
  let admin: ApiClient;
  let roomId: string;
  let roomId2: string;
  let roomId3: string;
  let pool: Pool;
  let tenantId: string;
  let ruleId: string;
  let scheduler: AutomationRetryScheduler;
  let automation: AutomationService;

  const TITLE = "Prepara camera prima dell'arrivo";
  const BUSINESS_DATE = "2027-03-10";

  async function setBusinessDate(date: string): Promise<void> {
    await pool.query("update tenants set business_date = $1 where id = $2", [date, tenantId]);
  }

  async function tasksWithTitle(): Promise<number> {
    const tasks = await admin.listTasks();
    return tasks.data.filter((t) => t.title === TITLE).length;
  }

  beforeAll(async () => {
    testApp = await bootApp();
    pool = testApp.app.get<Pool>(PG_POOL);
    scheduler = testApp.app.get(AutomationRetryScheduler);
    automation = testApp.app.get(AutomationService);
    admin = new ApiClient(testApp.baseUrl);
    const tenant = await admin.createTenant({
      name: "Hotel Trigger Data",
      timezone: "Europe/Rome",
      adminEmail: "date-trigger@e2e.test",
      adminPassword: "supersecret1",
      adminName: "Trigger Admin"
    });
    admin.setToken(tenant.data.token);
    roomId = (await admin.createRoom({ name: "Camera Trigger", baseRate: { amount: 9500, currency: "EUR" } })).data.id;
    roomId2 = (await admin.createRoom({ name: "Camera Trigger 2", baseRate: { amount: 9500, currency: "EUR" } })).data.id;
    roomId3 = (await admin.createRoom({ name: "Camera Trigger 3", baseRate: { amount: 9500, currency: "EUR" } })).data.id;
    const tenantRow = await pool.query("select id from tenants where name = $1", ["Hotel Trigger Data"]);
    tenantId = (tenantRow.rows[0] as { id: string }).id;
    await setBusinessDate(BUSINESS_DATE);
  }, 240_000);

  afterAll(async () => {
    await shutdownApp(testApp);
  }, 120_000);

  it("creates a relative-date rule and rejects a malformed shape", async () => {
    const rule = await admin.createAutomationRule({
      name: "Arrivo fra due giorni",
      triggerKind: "date_relative",
      anchor: "arrival",
      offsetDays: -2,
      taskType: "inspection",
      title: TITLE
    });
    expect(rule.status).toBe(201);
    expect(rule.data.triggerKind).toBe("date_relative");
    expect(rule.data.eventType).toBe("automation.date_due");
    expect(rule.data.anchor).toBe("arrival");
    expect(rule.data.offsetDays).toBe(-2);
    ruleId = rule.data.id;

    const outOfRange = await admin.createAutomationRule({
      name: "Offset fuori scala",
      triggerKind: "date_relative",
      anchor: "arrival",
      offsetDays: 31,
      taskType: "cleaning",
      title: "Non deve nascere"
    } as unknown as CreateAutomationRuleRequest);
    expect(outOfRange.status).toBe(422);

    const missingAnchor = await admin.createAutomationRule({
      name: "Senza riferimento",
      triggerKind: "date_relative",
      offsetDays: -1,
      taskType: "cleaning",
      title: "Non deve nascere"
    } as unknown as CreateAutomationRuleRequest);
    expect(missingAnchor.status).toBe(422);

    const eventWithAnchor = await admin.createAutomationRule({
      name: "Evento con data",
      triggerKind: "event",
      eventType: "reservation.confirmed",
      anchor: "arrival",
      taskType: "cleaning",
      title: "Non deve nascere"
    } as unknown as CreateAutomationRuleRequest);
    expect(eventWithAnchor.status).toBe(422);
  });

  it("fires on the property business date and is idempotent within the same day", async () => {
    // Arrival 2027-03-12 with offset -2 is due on the business date 2027-03-10.
    const due = await admin.createReservation({ roomId, guestName: "Ospite In Data", checkIn: "2027-03-12", checkOut: "2027-03-14" });
    expect(due.status).toBe(201);
    // Arrival 2027-03-20 is not due yet.
    await admin.createReservation({ roomId, guestName: "Ospite Futuro", checkIn: "2027-03-20", checkOut: "2027-03-22" });

    const tick = await scheduler.runOnce();
    expect(tick.dateTenants).toBeGreaterThanOrEqual(1);
    expect(tick.dateEvents).toBe(1);
    expect(tick.dateExecuted).toBe(1);
    expect(tick.dateSkipped).toBe(0);

    const runs = await admin.listAutomationRuns(ruleId);
    expect(runs.data).toHaveLength(1);
    expect(runs.data[0]!.status).toBe("executed");
    expect(runs.data[0]!.eventType).toBe("automation.date_due");
    expect(runs.data[0]!.taskId).toBeTruthy();
    expect(await tasksWithTitle()).toBe(1);

    // A second pass on the same business date gives the same cause: no second effect.
    const again = await scheduler.runOnce();
    expect(again.dateEvents).toBe(0);
    expect(again.dateExecuted).toBe(0);
    expect(await tasksWithTitle()).toBe(1);
  });

  it("cancels a materialized execution when the stay dates change, then fires on the new date", async () => {
    const moved = await admin.createReservation({ roomId: roomId2, guestName: "Ospite Spostato", checkIn: "2027-03-12", checkOut: "2027-03-14" });
    expect(moved.status).toBe(201);

    // Materialize without dispatching, then move the reservation before the run happens.
    const materialized = await automation.materializeDue(tenantId);
    expect(materialized.eventsCreated).toBe(1);
    await pool.query("update reservations set check_in = $1, check_out = $2 where id = $3", ["2027-04-01", "2027-04-03", moved.data.id]);

    const dispatched = await admin.dispatchAutomation();
    expect(dispatched.status).toBe(201);
    const cancelledRun = (await admin.listAutomationRuns(ruleId)).data.find((r) => r.aggregateId === moved.data.id);
    expect(cancelledRun).toBeTruthy();
    expect(cancelledRun!.status).toBe("skipped");
    expect(cancelledRun!.detail ?? "").toContain("esecuzione annullata");
    expect(cancelledRun!.detail ?? "").toContain("data soggiorno cambiata");
    expect(cancelledRun!.taskId).toBeNull();
    expect(await tasksWithTitle()).toBe(1);

    // The timer follows the new dates: arrival 2027-04-01 minus 2 days = 2027-03-30.
    await setBusinessDate("2027-03-30");
    const tick = await scheduler.runOnce();
    expect(tick.dateEvents).toBe(1);
    expect(tick.dateExecuted).toBe(1);
    expect(await tasksWithTitle()).toBe(2);
    await setBusinessDate(BUSINESS_DATE);
  });

  it("does not fire while the tenant is paused and skips cancelled reservations", async () => {
    const live = await admin.createReservation({ roomId: roomId2, guestName: "Ospite Pausa", checkIn: "2027-03-12", checkOut: "2027-03-14" });
    expect(live.status).toBe(201);
    const cancelled = await admin.createReservation({ roomId: roomId3, guestName: "Ospite Annullato", checkIn: "2027-03-12", checkOut: "2027-03-14" });
    expect(cancelled.status).toBe(201);
    const stateChange = await admin.updateReservationState(cancelled.data.id, { to: "cancelled", reason: "prova trigger data" });
    expect(stateChange.status).toBe(200);

    await admin.setAutomationPaused(true);
    const paused = await scheduler.runOnce();
    expect(paused.dateEvents).toBe(0);
    expect(paused.dateExecuted).toBe(0);
    expect(await tasksWithTitle()).toBe(2);

    // Resume: only the live reservation fires, the cancelled one never does.
    await admin.setAutomationPaused(false);
    const tick = await scheduler.runOnce();
    expect(tick.dateEvents).toBe(1);
    expect(tick.dateExecuted).toBe(1);
    expect(await tasksWithTitle()).toBe(3);
  });
});
