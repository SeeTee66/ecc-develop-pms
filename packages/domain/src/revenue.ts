/**
 * Assisted RMS — restriction advice (FR-07-04).
 *
 * FR-07-04 asks for "prezzo e restrizioni" suggestions with reasons and within
 * constraints. Price advice lives in the API service; this module holds the
 * deterministic length-of-stay policy so it can be unit tested in isolation.
 *
 * The function only *advises*: it returns the minimum stay worth proposing, or
 * null when the current restriction already matches the policy or the property
 * is already closed. Nothing here writes a restriction (DEC-07b/DEC-08: A1).
 */

export type RestrictionSuggestionInput = {
  /** 0..1 share of sellable rooms sold for that night. */
  occupancy: number;
  /** Nights picked up in the recent pickup window for that date. */
  pickupNights: number;
  /** Rooms sellable on that date (technical state available). */
  sellableRooms: number;
  /** Effective minimum stay already in force for the room/date, if any. */
  currentMinStay: number | null;
  /** Effective maximum stay already in force, if any (a ceiling to respect). */
  currentMaxStay: number | null;
  /** A stop-sell already closes the night: revenue advice adds nothing. */
  currentStopSell: boolean;
};

export type RestrictionSuggestion = {
  minStay: number;
  reasons: string[];
};

const VERY_HIGH_DEMAND = 0.95;
const HIGH_DEMAND = 0.85;
const LOW_DEMAND = 0.4;

/**
 * Same inputs => same advice. Order of rules is the policy:
 * sold out nights protect the rate with 3 nights, high demand with 2, and a
 * night that is empty with no pickup at all reopens short stays (1 night).
 */
export function suggestMinimumStay(input: RestrictionSuggestionInput): RestrictionSuggestion | null {
  if (input.sellableRooms <= 0) return null;
  if (input.currentStopSell) return null;

  const pct = Math.round(input.occupancy * 100);
  const reasons: string[] = [];
  let minStay: number;

  if (input.occupancy >= VERY_HIGH_DEMAND) {
    minStay = 3;
    reasons.push(`occupazione ${pct}% >= 95%`);
    reasons.push("permanenza minima 3 notti a protezione del ricavo");
  } else if (input.occupancy >= HIGH_DEMAND) {
    minStay = 2;
    reasons.push(`occupazione ${pct}% >= 85%`);
    reasons.push("permanenza minima 2 notti per allungare la permanenza");
  } else if (input.occupancy <= LOW_DEMAND && input.pickupNights === 0) {
    minStay = 1;
    reasons.push(`occupazione ${pct}% <= 40% e nessun pickup`);
    reasons.push("permanenza minima 1 notte per riaprire le vendite brevi");
  } else {
    return null;
  }

  // Never propose outside an existing maximum stay, and never repeat the
  // current value: a suggestion only exists when it changes something.
  if (input.currentMaxStay !== null && minStay > input.currentMaxStay) return null;
  if (input.currentMinStay !== null && input.currentMinStay === minStay) return null;

  return { minStay, reasons };
}
