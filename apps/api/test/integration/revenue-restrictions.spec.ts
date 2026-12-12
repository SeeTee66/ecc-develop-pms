/**
 * Assisted RMS restriction advice (T3.8, FR-07-04): minimum-stay suggestions
 * derived from the same demand inputs as prices. The advice is stored and
 * dismissable and never becomes a date_restrictions row.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { bootApp, shutdownApp, type TestApp } from "./app";
import { ApiClient, isoDateFromNow } from "./index";

const DAY1 = isoDateFromNow(90); // sold out
const DAY2 = isoDateFromNow(91); // empty, no pickup
const DAY3 = isoDateFromNow(92); // sold out, but a 3-night minimum is already in force
const END = isoDateFromNow(93);

describe("assisted RMS restriction suggestions (FR-07-04)", () => {
  let testApp: TestApp;
  let admin: ApiClient;
  let other: ApiClient;
  const roomIds: string[] = [];

  beforeAll(async () => {
    testApp = await bootApp();
    admin = new ApiClient(testApp.baseUrl);
    const tenant = await admin.createTenant({
      name: "Hotel Restrizioni",
      timezone: "Europe/Rome",
      adminEmail: "revenue-restrictions@e2e.test",
      adminPassword: "supersecret1",
      adminName: "Revenue Admin"
    });
    admin.setToken(tenant.data.token);

    for (const name of ["Rev A", "Rev B"]) {
      const room = await admin.createRoom({ name, baseRate: { amount: 12000, currency: "EUR" } });
      roomIds.push(room.data.id);
    }

    for (const day of [DAY1, DAY3]) {
      for (const roomId of roomIds) {
        const reservation = await admin.createReservation({ roomId, guestName: "Ospite Pieno", checkIn: day, checkOut: isoDateFromNow(day === DAY1 ? 91 : 93) });
        await admin.updateReservationState(reservation.data.id, { to: "confirmed", reason: "confermata" });
      }
    }

    const existing = await admin.upsertRestriction({ stayDate: DAY3, minStay: 3 });
    expect([200, 201]).toContain(existing.status);

    other = new ApiClient(testApp.baseUrl);
    const t2 = await other.createTenant({
      name: "Hotel Restrizioni B",
      timezone: "Europe/Rome",
      adminEmail: "revenue-restrictions-b@e2e.test",
      adminPassword: "supersecret1",
      adminName: "B Admin"
    });
    other.setToken(t2.data.token);
  }, 240_000);

  afterAll(async () => {
    await shutdownApp(testApp);
  }, 120_000);

  it("advises three nights on a sold-out date and one night on an empty one", async () => {
    const generated = await admin.generateRestrictionSuggestions(DAY1, END);
    expect(generated.status).toBe(201);
    // 2 rooms × 2 advised nights (DAY2 empty, DAY1 sold out); DAY3 is skipped
    // because its minimum stay already equals the policy.
    expect(generated.data).toHaveLength(4);

    const soldOut = generated.data.filter((s) => s.date === DAY1);
    const empty = generated.data.filter((s) => s.date === DAY2);
    expect(soldOut).toHaveLength(2);
    expect(empty).toHaveLength(2);
    expect(soldOut.every((s) => s.suggestedMinStay === 3 && s.occupancy === 1)).toBe(true);
    expect(empty.every((s) => s.suggestedMinStay === 1 && s.occupancy === 0)).toBe(true);
    expect(generated.data.some((s) => s.date === DAY3)).toBe(false);
    for (const suggestion of generated.data) {
      expect(suggestion.rationale).toContain("nessuna applicazione automatica");
    }
  });

  it("regenerates the same advice without duplicating rows", async () => {
    const first = await admin.listRestrictionSuggestions(DAY1, END);
    const again = await admin.generateRestrictionSuggestions(DAY1, END);
    expect(again.data.map((s) => s.id).sort()).toEqual(first.data.map((s) => s.id).sort());
  });

  it("never applies the advice: restrictions stay exactly as entered", async () => {
    const restrictions = await admin.listRestrictions(DAY1, END);
    expect(restrictions.data).toHaveLength(1);
    expect(restrictions.data[0]!.stayDate).toBe(DAY3);
    expect(restrictions.data[0]!.minStay).toBe(3);
  });

  it("updates open advice when demand changes instead of duplicating it", async () => {
    const open = await admin.listRestrictionSuggestions(DAY1, END);
    const emptyNight = open.data.find((s) => s.date === DAY2)!;
    expect(emptyNight.suggestedMinStay).toBe(1);

    // Book the empty night out: the relaxation advice must turn into a 3-night
    // minimum, on the same open row (one advice per room/night).
    for (const roomId of roomIds) {
      const reservation = await admin.createReservation({ roomId, guestName: "Riempimento", checkIn: DAY2, checkOut: DAY3 });
      expect(reservation.status).toBe(201);
      await admin.updateReservationState(reservation.data.id, { to: "confirmed", reason: "confermata" });
    }

    const regenerated = await admin.generateRestrictionSuggestions(DAY1, END);
    const sameKey = regenerated.data.filter((s) => s.date === DAY2 && s.roomId === emptyNight.roomId);
    expect(sameKey).toHaveLength(1);
    expect(sameKey[0]!.id).toBe(emptyNight.id);
    expect(sameKey[0]!.suggestedMinStay).toBe(3);
    expect(sameKey[0]!.rationale).toContain("occupazione 100%");
  });

  it("removes advice that an existing restriction already covers", async () => {
    await admin.upsertRestriction({ stayDate: DAY2, minStay: 3 });

    const regenerated = await admin.generateRestrictionSuggestions(DAY1, END);
    expect(regenerated.data.filter((s) => s.date === DAY2)).toEqual([]);
    // The sold-out DAY1 advice is still there: the policy did not change there.
    expect(regenerated.data.filter((s) => s.date === DAY1)).toHaveLength(2);
  });

  it("dismisses advice and keeps it out of the open list", async () => {
    const open = await admin.listRestrictionSuggestions(DAY1, END);
    const target = open.data[0]!;

    const dismissed = await admin.dismissRestrictionSuggestion(target.id);
    expect(dismissed.status).toBe(200);
    expect(dismissed.data.status).toBe("dismissed");

    const stillOpen = await admin.listRestrictionSuggestions(DAY1, END);
    expect(stillOpen.data.map((s) => s.id)).not.toContain(target.id);

    const audit = await admin.raw<{ action: string }[]>("GET", "/audit?entityType=date_restriction&limit=100");
    expect(audit.data.some((entry) => entry.action === "revenue.restriction_suggestion_dismissed")).toBe(true);
  });

  it("rejects an invalid window and an empty body", async () => {
    const invalid = await admin.generateRestrictionSuggestions(END, DAY1);
    expect(invalid.status).toBe(422);
    const invalidList = await admin.raw("GET", `/revenue/restriction-suggestions?from=${END}&to=${DAY1}`);
    expect(invalidList.status).toBe(422);
  });

  it("keeps suggestions apart per tenant", async () => {
    const foreign = await other.listRestrictionSuggestions(DAY1, END);
    expect(foreign.status).toBe(200);
    expect(foreign.data).toEqual([]);
  });
});
