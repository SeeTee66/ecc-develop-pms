/**
 * Assisted RMS (T3.8, FR-07-01/03/04): deterministic, explainable suggestions
 * that are never applied. Generation is idempotent per room/date while open.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { bootApp, shutdownApp, type TestApp } from "./app";
import { ApiClient, isoDateFromNow } from "./index";

const DAY1 = isoDateFromNow(70);
const DAY2 = isoDateFromNow(71);
const END = isoDateFromNow(72);

describe("assisted RMS suggestions (T3.8)", () => {
  let testApp: TestApp;
  let admin: ApiClient;
  let other: ApiClient;
  const roomIds: string[] = [];

  beforeAll(async () => {
    testApp = await bootApp();
    admin = new ApiClient(testApp.baseUrl);
    const tenant = await admin.createTenant({
      name: "Hotel Revenue",
      timezone: "Europe/Rome",
      adminEmail: "revenue@e2e.test",
      adminPassword: "supersecret1",
      adminName: "Revenue Admin"
    });
    admin.setToken(tenant.data.token);

    for (const name of ["Rev 1", "Rev 2", "Rev 3", "Rev 4"]) {
      const room = await admin.createRoom({ name, baseRate: { amount: 10000, currency: "EUR" } });
      roomIds.push(room.data.id);
    }

    // DAY1 is sold out (4/4); DAY2 has no bookings at all.
    for (const roomId of roomIds) {
      const reservation = await admin.createReservation({ roomId, guestName: "Gruppo Pieno", checkIn: DAY1, checkOut: DAY2 });
      await admin.updateReservationState(reservation.data.id, { to: "confirmed", reason: "confermata" });
    }

    other = new ApiClient(testApp.baseUrl);
    const t2 = await other.createTenant({
      name: "Hotel Revenue B",
      timezone: "Europe/Rome",
      adminEmail: "revenue-b@e2e.test",
      adminPassword: "supersecret1",
      adminName: "B Admin"
    });
    other.setToken(t2.data.token);
  }, 240_000);

  afterAll(async () => {
    await shutdownApp(testApp);
  }, 120_000);

  it("proposes a higher rate on the sold-out night and a lower one on the empty night", async () => {
    const generated = await admin.generateRevenueSuggestions(DAY1, END);
    expect(generated.status).toBe(201);
    expect(generated.data).toHaveLength(8); // 4 rooms × 2 nights

    const soldOut = generated.data.filter((s) => s.date === DAY1);
    const empty = generated.data.filter((s) => s.date === DAY2);
    expect(soldOut).toHaveLength(4);
    expect(empty).toHaveLength(4);
    expect(soldOut.every((s) => s.occupancy === 1 && s.deltaPct > 0)).toBe(true);
    expect(empty.every((s) => s.occupancy === 0 && s.deltaPct < 0)).toBe(true);

    for (const suggestion of generated.data) {
      expect(suggestion.suggestedRate.amount).toBeGreaterThanOrEqual(suggestion.floor.amount);
      expect(suggestion.suggestedRate.amount).toBeLessThanOrEqual(suggestion.ceiling.amount);
      expect(suggestion.rationale).toContain("nessuna applicazione automatica");
    }
  });

  it("is deterministic and refreshes open suggestions instead of duplicating them", async () => {
    const first = await admin.listRevenueSuggestions(DAY1, END);
    const before = new Map(first.data.map((s) => [`${s.roomId}-${s.date}`, s.suggestedRate.amount]));

    const regenerated = await admin.generateRevenueSuggestions(DAY1, END);
    expect(regenerated.status).toBe(201);
    expect(regenerated.data).toHaveLength(8);
    expect(regenerated.data.map((s) => s.id).sort()).toEqual(first.data.map((s) => s.id).sort());
    for (const suggestion of regenerated.data) {
      expect(suggestion.suggestedRate.amount).toBe(before.get(`${suggestion.roomId}-${suggestion.date}`));
    }
  });

  it("never applies the advice: rates and room prices are unchanged", async () => {
    const rooms = await admin.listRooms();
    expect(rooms.data.every((r) => r.baseRate.amount === 10000)).toBe(true);
    const rates = await admin.listRates();
    expect(rates.data).toEqual([]);
  });

  it("dismisses a suggestion and regenerates a fresh one for that night", async () => {
    const open = await admin.listRevenueSuggestions(DAY1, END);
    const target = open.data[0]!;

    const dismissed = await admin.dismissRevenueSuggestion(target.id);
    expect(dismissed.status).toBe(200);
    expect(dismissed.data.status).toBe("dismissed");

    const stillOpen = await admin.listRevenueSuggestions(DAY1, END);
    expect(stillOpen.data.map((s) => s.id)).not.toContain(target.id);

    const again = await admin.generateRevenueSuggestions(DAY1, END);
    expect(again.data).toHaveLength(8);
    expect(again.data.map((s) => s.id)).not.toContain(target.id);
  });

  it("rejects an invalid window", async () => {
    const invalid = await admin.generateRevenueSuggestions(END, DAY1);
    expect(invalid.status).toBe(422);
  });

  it("keeps suggestions apart per tenant", async () => {
    const foreign = await other.listRevenueSuggestions(DAY1, END);
    expect(foreign.status).toBe(200);
    expect(foreign.data).toEqual([]);
  });
});
