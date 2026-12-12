import { addIsoDays, stayNights } from './rates';

/**
 * Legacy migration dry run (X.4, E2E-15).
 *
 * An import starts as an analysis, never as a write: the export is compared with
 * the target property and with itself, and the result is a list of blocking
 * issues plus a reconciliation of the money the old system declares. Only a run
 * with zero blocking issues can be approved for cutover (DEC-23).
 *
 * Why the checks look like this:
 * - nightly detail is mandatory, because BR-07 requires the acquired price to be
 *   reconstructible night by night: an import that only carries a reservation
 *   total cannot reproduce the contract it replaces;
 * - every reference (room, guest, reservation) is resolved inside the same file,
 *   so a dangling reference is caught before any write;
 * - overlaps are checked twice: inside the export (BR-06 would be violated by the
 *   imported data itself) and against reservations already in the target property
 *   (importing them would double-book a night that is currently sold);
 * - the declared receivable/payments must equal the sums computed from the rows.
 *   A mismatch means the export lost information: it blocks, it is not a warning.
 */

export type LegacyRoomInput = { code: string; name: string; baseRateMinor: number };

export type LegacyRatePlanInput = {
  code: string;
  roomCode: string | null;
  name: string;
  amountMinor: number;
  validFrom: string;
  validTo: string;
  daysOfWeek?: number[];
};

export type LegacyGuestInput = {
  code: string;
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
  marketingConsent?: boolean;
};

export type LegacyNightInput = { date: string; amountMinor: number };

export type LegacyReservationInput = {
  code: string;
  roomCode: string;
  guestCode: string | null;
  guestName: string;
  checkIn: string;
  checkOut: string;
  state: string;
  totalMinor: number;
  currency?: string;
  nightly: LegacyNightInput[];
};

export type LegacyExportInput = {
  format: string;
  property: { name: string; timezone: string; currency: string };
  rooms: LegacyRoomInput[];
  ratePlans: LegacyRatePlanInput[];
  guests: LegacyGuestInput[];
  reservations: LegacyReservationInput[];
  openBalances: Array<{ reservationCode: string; balanceMinor: number }>;
  payments: Array<{ reservationCode: string; amountMinor: number }>;
  totals: { receivableMinor: number; paymentsMinor: number };
};

export type MigrationTarget = {
  currency: string;
  timezone: string;
  rooms: Array<{ name: string }>;
  reservations: Array<{ roomName: string; checkIn: string; checkOut: string }>;
};

export type MigrationIssue = {
  severity: 'blocking' | 'warning';
  code: string;
  entity: 'export' | 'room' | 'rate_plan' | 'guest' | 'reservation' | 'balance' | 'payment';
  ref: string;
  message: string;
};

export type MigrationSummary = {
  rooms: number;
  ratePlans: number;
  guests: number;
  reservations: number;
  nights: number;
  openBalances: number;
  payments: number;
};

export type MigrationReconciliation = {
  declaredReceivableMinor: number;
  computedReceivableMinor: number;
  receivableDifferenceMinor: number;
  declaredPaymentsMinor: number;
  computedPaymentsMinor: number;
  paymentsDifferenceMinor: number;
  matched: boolean;
};

export type MigrationAnalysis = {
  summary: MigrationSummary;
  issues: MigrationIssue[];
  reconciliation: MigrationReconciliation;
  blockingCount: number;
  warningCount: number;
  ready: boolean;
};

const MAX_ISSUES_PER_CODE = 20;

function normalise(value: string): string {
  return value.trim().toLowerCase();
}

function duplicates(codes: string[]): string[] {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const code of codes.map(normalise)) {
    if (seen.has(code)) repeated.add(code);
    seen.add(code);
  }
  return [...repeated];
}

function nightCount(checkIn: string, checkOut: string): number {
  try {
    return stayNights(checkIn, checkOut).length;
  } catch {
    return 0;
  }
}

function overlaps(a: { checkIn: string; checkOut: string }, b: { checkIn: string; checkOut: string }): boolean {
  return a.checkIn < b.checkOut && a.checkOut > b.checkIn;
}

export function analyzeLegacyExport(exported: LegacyExportInput, target: MigrationTarget): MigrationAnalysis {
  const issues: MigrationIssue[] = [];
  const add = (issue: MigrationIssue): void => {
    const sameCode = issues.filter((i) => i.code === issue.code);
    if (sameCode.length >= MAX_ISSUES_PER_CODE) return;
    issues.push(issue);
  };
  const block = (code: string, entity: MigrationIssue['entity'], ref: string, message: string): void =>
    add({ severity: 'blocking', code, entity, ref, message });
  const warn = (code: string, entity: MigrationIssue['entity'], ref: string, message: string): void =>
    add({ severity: 'warning', code, entity, ref, message });

  const roomsByCode = new Map(exported.rooms.map((room) => [normalise(room.code), room]));
  const guestsByCode = new Map(exported.guests.map((guest) => [normalise(guest.code), guest]));
  const reservationsByCode = new Map(exported.reservations.map((reservation) => [normalise(reservation.code), reservation]));

  // --- property level ------------------------------------------------------
  if (exported.property.currency !== target.currency) {
    block(
      'PROPERTY_CURRENCY_MISMATCH',
      'export',
      exported.property.currency,
      'export currency ' + exported.property.currency + ' differs from the property currency ' + target.currency
    );
  }
  if (exported.property.timezone !== target.timezone) {
    warn(
      'PROPERTY_TIMEZONE_MISMATCH',
      'export',
      exported.property.timezone,
      'export timezone ' + exported.property.timezone + ' differs from the property timezone ' + target.timezone + ': confirm the local dates were exported in property time'
    );
  }

  // --- duplicate legacy codes ---------------------------------------------
  for (const code of duplicates(exported.rooms.map((r) => r.code))) block('DUPLICATE_ROOM_CODE', 'room', code, 'room code appears more than once in the export');
  for (const code of duplicates(exported.guests.map((g) => g.code))) block('DUPLICATE_GUEST_CODE', 'guest', code, 'guest code appears more than once in the export');
  for (const code of duplicates(exported.reservations.map((r) => r.code))) block('DUPLICATE_RESERVATION_CODE', 'reservation', code, 'reservation code appears more than once in the export');
  for (const code of duplicates(exported.ratePlans.map((r) => r.code))) block('DUPLICATE_RATE_PLAN_CODE', 'rate_plan', code, 'rate plan code appears more than once in the export');

  // --- rate plans ----------------------------------------------------------
  for (const plan of exported.ratePlans) {
    if (plan.roomCode && !roomsByCode.has(normalise(plan.roomCode))) {
      block('UNKNOWN_ROOM_REF', 'rate_plan', plan.code, 'rate plan ' + plan.code + ' points at room ' + plan.roomCode + ' which is not in the export');
    }
    if (plan.validTo < plan.validFrom) {
      block('INVALID_DATE_RANGE', 'rate_plan', plan.code, 'rate plan ' + plan.code + ' ends before it starts');
    }
  }

  // --- guests --------------------------------------------------------------
  const seenEmails = new Set<string>();
  for (const guest of exported.guests) {
    if (!guest.email) continue;
    const email = normalise(guest.email);
    if (seenEmails.has(email)) {
      warn('DUPLICATE_GUEST_EMAIL', 'guest', guest.code, 'email ' + guest.email + ' appears on more than one guest: the target keeps one guest per email');
    }
    seenEmails.add(email);
  }

  const targetRoomNames = new Set(target.rooms.map((room) => normalise(room.name)));

  // --- reservations -------------------------------------------------------
  let nights = 0;
  const imported = exported.reservations.map((reservation) => ({
    ...reservation,
    roomName: roomsByCode.get(normalise(reservation.roomCode))?.name ?? '',
    nights: nightCount(reservation.checkIn, reservation.checkOut)
  }));

  for (const reservation of imported) {
    nights += reservation.nights;
    if (!roomsByCode.has(normalise(reservation.roomCode))) {
      block('UNKNOWN_ROOM_REF', 'reservation', reservation.code, 'reservation ' + reservation.code + ' points at room ' + reservation.roomCode + ' which is not in the export');
    }
    if (reservation.guestCode && !guestsByCode.has(normalise(reservation.guestCode))) {
      block('UNKNOWN_GUEST_REF', 'reservation', reservation.code, 'reservation ' + reservation.code + ' points at guest ' + reservation.guestCode + ' which is not in the export');
    }
    if (reservation.nights <= 0) {
      block('INVALID_DATE_RANGE', 'reservation', reservation.code, 'reservation ' + reservation.code + ' does not cover at least one night');
      continue;
    }

    const currency = reservation.currency ?? exported.property.currency;
    if (currency !== target.currency) {
      block('CURRENCY_MISMATCH', 'reservation', reservation.code, 'reservation ' + reservation.code + ' is in ' + currency + ', the property bills in ' + target.currency);
    }

    const expectedNights: string[] = [];
    for (let index = 0; index < reservation.nights; index += 1) {
      expectedNights.push(addIsoDays(reservation.checkIn, index));
    }
    const gotNights = reservation.nightly.map((night) => night.date);
    const uniqueNights = new Set(gotNights);
    if (uniqueNights.size !== gotNights.length) {
      block('NIGHTLY_DUPLICATE', 'reservation', reservation.code, 'reservation ' + reservation.code + ' repeats a night date');
    }
    const missing = expectedNights.filter((date) => !uniqueNights.has(date));
    const extra = gotNights.filter((date) => !expectedNights.includes(date));
    if (missing.length > 0 || extra.length > 0) {
      block(
        'NIGHTLY_GAP',
        'reservation',
        reservation.code,
        'reservation ' + reservation.code + ' nightly detail does not cover [' + reservation.checkIn + ', ' + reservation.checkOut + ')' +
          (missing.length ? '; missing ' + missing.join(', ') : '') +
          (extra.length ? '; outside the stay ' + extra.join(', ') : '')
      );
    }

    const nightlyTotal = reservation.nightly.reduce((sum, night) => sum + night.amountMinor, 0);
    if (nightlyTotal !== reservation.totalMinor) {
      block(
        'NIGHTLY_TOTAL_MISMATCH',
        'reservation',
        reservation.code,
        'reservation ' + reservation.code + ' declares ' + reservation.totalMinor + ' but its nights sum to ' + nightlyTotal
      );
    }
  }

  // Overlaps inside the export: the imported data itself would break BR-06.
  for (let a = 0; a < imported.length; a += 1) {
    for (let b = a + 1; b < imported.length; b += 1) {
      const left = imported[a]!;
      const right = imported[b]!;
      if (normalise(left.roomCode) !== normalise(right.roomCode)) continue;
      if (!overlaps(left, right)) continue;
      block(
        'OVERLAPPING_RESERVATIONS',
        'reservation',
        left.code + '/' + right.code,
        'reservations ' + left.code + ' and ' + right.code + ' both hold room ' + left.roomCode + ' on overlapping dates'
      );
    }
  }

  // Overlaps with what the target property already sells.
  for (const reservation of imported) {
    if (!reservation.roomName) continue;
    if (!targetRoomNames.has(normalise(reservation.roomName))) continue;
    for (const existing of target.reservations) {
      if (normalise(existing.roomName) !== normalise(reservation.roomName)) continue;
      if (!overlaps(reservation, existing)) continue;
      block(
        'EXISTING_RESERVATION_CONFLICT',
        'reservation',
        reservation.code,
        'reservation ' + reservation.code + ' overlaps a reservation already in ' + reservation.roomName + ' (' + existing.checkIn + ' -> ' + existing.checkOut + ')'
      );
    }
  }

  // --- money reconciliation ------------------------------------------------
  let computedReceivable = 0;
  for (const balance of exported.openBalances) {
    if (!reservationsByCode.has(normalise(balance.reservationCode))) {
      block('UNKNOWN_RESERVATION_REF', 'balance', balance.reservationCode, 'open balance points at reservation ' + balance.reservationCode + ' which is not in the export');
      continue;
    }
    computedReceivable += balance.balanceMinor;
  }

  let computedPayments = 0;
  for (const payment of exported.payments) {
    if (!reservationsByCode.has(normalise(payment.reservationCode))) {
      block('UNKNOWN_RESERVATION_REF', 'payment', payment.reservationCode, 'payment points at reservation ' + payment.reservationCode + ' which is not in the export');
      continue;
    }
    computedPayments += payment.amountMinor;
  }

  const receivableDifference = exported.totals.receivableMinor - computedReceivable;
  const paymentsDifference = exported.totals.paymentsMinor - computedPayments;
  if (receivableDifference !== 0) {
    block(
      'RECEIVABLE_MISMATCH',
      'balance',
      'receivable',
      'the export declares ' + exported.totals.receivableMinor + ' receivable but its open balances sum to ' + computedReceivable
    );
  }
  if (paymentsDifference !== 0) {
    block(
      'PAYMENTS_MISMATCH',
      'payment',
      'payments',
      'the export declares ' + exported.totals.paymentsMinor + ' collected but its payments sum to ' + computedPayments
    );
  }

  const reconciliation: MigrationReconciliation = {
    declaredReceivableMinor: exported.totals.receivableMinor,
    computedReceivableMinor: computedReceivable,
    receivableDifferenceMinor: receivableDifference,
    declaredPaymentsMinor: exported.totals.paymentsMinor,
    computedPaymentsMinor: computedPayments,
    paymentsDifferenceMinor: paymentsDifference,
    matched: receivableDifference === 0 && paymentsDifference === 0
  };

  const blockingCount = issues.filter((issue) => issue.severity === 'blocking').length;
  const warningCount = issues.filter((issue) => issue.severity === 'warning').length;

  return {
    summary: {
      rooms: exported.rooms.length,
      ratePlans: exported.ratePlans.length,
      guests: exported.guests.length,
      reservations: exported.reservations.length,
      nights,
      openBalances: exported.openBalances.length,
      payments: exported.payments.length
    },
    issues,
    reconciliation,
    blockingCount,
    warningCount,
    ready: blockingCount === 0
  };
}
