import { describe, expect, it } from "vitest";
import { suggestMinimumStay, type RestrictionSuggestionInput } from "../src/revenue";

function input(overrides: Partial<RestrictionSuggestionInput> = {}): RestrictionSuggestionInput {
  return {
    occupancy: 0.5,
    pickupNights: 0,
    sellableRooms: 4,
    currentMinStay: null,
    currentMaxStay: null,
    currentStopSell: false,
    ...overrides
  };
}

describe("suggestMinimumStay (FR-07-04)", () => {
  it("protects a sold-out night with three nights", () => {
    const suggestion = suggestMinimumStay(input({ occupancy: 1 }));
    expect(suggestion?.minStay).toBe(3);
    expect(suggestion?.reasons.join(" ")).toContain("occupazione 100%");
  });

  it("proposes two nights from 85% occupancy", () => {
    expect(suggestMinimumStay(input({ occupancy: 0.85 }))?.minStay).toBe(2);
    expect(suggestMinimumStay(input({ occupancy: 0.94 }))?.minStay).toBe(2);
  });

  it("reopens short stays on an empty night with no pickup", () => {
    const suggestion = suggestMinimumStay(input({ occupancy: 0, currentMinStay: 3 }));
    expect(suggestion?.minStay).toBe(1);
    expect(suggestion?.reasons.join(" ")).toContain("nessun pickup");
  });

  it("stays silent on an empty night that has picked up demand", () => {
    expect(suggestMinimumStay(input({ occupancy: 0, pickupNights: 3 }))).toBeNull();
  });

  it("stays silent in the middle band", () => {
    expect(suggestMinimumStay(input({ occupancy: 0.6 }))).toBeNull();
    expect(suggestMinimumStay(input({ occupancy: 0.4, pickupNights: 2 }))).toBeNull();
  });

  it("never advises when the night is already stop-sold", () => {
    expect(suggestMinimumStay(input({ occupancy: 1, currentStopSell: true }))).toBeNull();
  });

  it("does not repeat the minimum stay already in force", () => {
    expect(suggestMinimumStay(input({ occupancy: 1, currentMinStay: 3 }))).toBeNull();
    expect(suggestMinimumStay(input({ occupancy: 0.1, currentMinStay: 1 }))).toBeNull();
  });

  it("respects an existing maximum stay instead of proposing an impossible one", () => {
    expect(suggestMinimumStay(input({ occupancy: 1, currentMaxStay: 2 }))).toBeNull();
    expect(suggestMinimumStay(input({ occupancy: 0.9, currentMaxStay: 5 }))?.minStay).toBe(2);
  });

  it("ignores a property with no sellable rooms", () => {
    expect(suggestMinimumStay(input({ occupancy: 1, sellableRooms: 0 }))).toBeNull();
  });
});
