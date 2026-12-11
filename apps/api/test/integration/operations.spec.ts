/**
 * Operational reports (T3.9, FR-17/22): housekeeping performance, deterministic
 * forecast (booked vs estimated kept apart) and provenance-based segments.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { bootApp, shutdownApp, type TestApp } from "./app";
import { ApiClient, isoDateFromNow } from "./index";

const DAY1 = isoDateFromNow(1);
const DAY2 = isoDateFromNow(2);
const END = isoDateFromNow(3);
const START = isoDateFromNow(0);

describe("operational reports (T3.9)", () => {
  let testApp: TestApp;
  let admin: ApiClient;
  let other: ApiClient;
  let slug: string;
  let engineRoom: string;

  beforeAll(async () => {
    testApp = await bootApp();
    admin = new ApiClient(testApp.baseUrl);
    const tenant = await admin.createTenant({
      name: "Hotel Report",
      timezone: "Europe/Rome",
      adminEmail: "report@e2e.test",
      adminPassword: "supersecret1",
      adminName: "Report Admin"
    });
    admin.setToken(tenant.data.token);
    slug = (tenant.data as { slug: string }).slug;

    const directRoom = (await admin.createRoom({ name: "Diretta Report", baseRate: { amount: 10000, currency: "EUR" } })).data.id;
    engineRoom = (await admin.createRoom({ name: "Web Report", baseRate: { amount: 12000, currency: "EUR" } })).data.id;
    const groupRoom = (await admin.createRoom({ name: "Gruppo Report", baseRate: { amount: 9000, currency: "EUR" } })).data.id;

    // Direct: staff reservation, confirmed, two nights.
    const direct = await admin.createReservation({ roomId: directRoom, guestName: "Diretto Report", checkIn: DAY1, checkOut: END });
    await admin.updateReservationState(direct.data.id, { to: "confirmed", reason: "confermata" });

    // Booking engine: hold + booking (provisional), one night.
    const holdRes = await fetch(`${testApp.baseUrl}/public/hotels/${slug}/holds`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ roomId: engineRoom, checkIn: DAY1, checkOut: DAY2, guestName: "Web Report", guestEmail: "web.report@example.com" })
    });
    expect(holdRes.status).toBe(201);
    const hold = (await holdRes.json()) as { token: string };
    const bookingRes = await fetch(`${testApp.baseUrl}/public/hotels/${slug}/bookings`, {
      method: "POST",
      headers: { "content-type": "application/json", "Idempotency-Key": "ops-report-0001" },
      body: JSON.stringify({ holdToken: hold.token })
    });
    expect(bookingRes.status).toBe(201);

    // Group: contract pickup over two nights.
    const block = await admin.createGroup({
      name: "Blocco Report",
      checkIn: DAY1,
      checkOut: END,
      roomIds: [groupRoom],
      currency: "EUR"
    });
    const pickup = await admin.pickupGroup(block.data.id, { roomId: groupRoom, checkIn: DAY1, checkOut: END, guestName: "Gruppo Report" });
    expect(pickup.status).toBe(201);

    // Housekeeping: one completed task inside the window.
    const task = await admin.createTask({ roomId: directRoom, type: "inspection", title: "Ispezione report" });
    await admin.completeTask(task.data.id, "ok");

    other = new ApiClient(testApp.baseUrl);
    const t2 = await other.createTenant({
      name: "Hotel Report B",
      timezone: "Europe/Rome",
      adminEmail: "report-b@e2e.test",
      adminPassword: "supersecret1",
      adminName: "B Admin"
    });
    other.setToken(t2.data.token);
  }, 240_000);

  afterAll(async () => {
    await shutdownApp(testApp);
  }, 120_000);

  it("reports housekeeping performance for tasks created in the window", async () => {
    const report = await admin.getOperationsReport(START, END);
    expect(report.status).toBe(200);
    expect(report.data.housekeeping.total).toBe(1);
    expect(report.data.housekeeping.done).toBe(1);
    expect(report.data.housekeeping.avgCompletionHours).not.toBeNull();
    expect(report.data.housekeeping.avgCompletionHours!).toBeGreaterThanOrEqual(0);
    expect(report.data.housekeeping.byAssignee).toEqual([{ userId: null, name: "non assegnato", done: 1 }]);
  });

  it("keeps booked and estimated nights apart in the forecast", async () => {
    const report = await admin.getOperationsReport(START, END);
    const forecast = report.data.forecast;
    expect(forecast.horizonDays).toBe(3);
    expect(forecast.availableNights).toBe(9); // 3 rooms × 3 days
    expect(forecast.bookedNights).toBe(5); // direct 2 + engine 1 + group 2
    expect(forecast.byDay[1]!.bookedNights).toBe(3);
    expect(forecast.byDay[2]!.bookedNights).toBe(2);
    expect(forecast.projectedNightsLow).toBe(forecast.bookedNights);
    expect(forecast.projectedNightsHigh).toBeGreaterThanOrEqual(forecast.projectedNightsLow);
    expect(forecast.method).toContain("stima deterministica");
  });

  it("splits segments from real provenance links", async () => {
    const report = await admin.getOperationsReport(START, END);
    const bySegment = new Map(report.data.segments.map((s) => [s.segment, s]));
    expect(bySegment.get("direct")).toMatchObject({ reservations: 1, roomNights: 2 });
    expect(bySegment.get("direct")!.revenue.amount).toBe(20000);
    expect(bySegment.get("booking_engine")).toMatchObject({ reservations: 1, roomNights: 1 });
    expect(bySegment.get("booking_engine")!.revenue.amount).toBe(12000);
    expect(bySegment.get("group")).toMatchObject({ reservations: 1, roomNights: 2 });
    expect(bySegment.get("group")!.revenue.amount).toBe(18000);
  });

  it("rejects an invalid window and isolates tenants", async () => {
    const invalid = await admin.getOperationsReport(END, DAY1);
    expect(invalid.status).toBe(422);

    const foreign = await other.getOperationsReport(START, END);
    expect(foreign.status).toBe(200);
    expect(foreign.data.housekeeping.total).toBe(0);
    expect(foreign.data.forecast.bookedNights).toBe(0);
    expect(foreign.data.segments.every((s) => s.roomNights === 0)).toBe(true);
  });
});
