import type { UserRole } from '@resmart/contracts';

/**
 * Permission model (spec §2.2): "I ruoli sono modelli configurabili, non
 * autorizzazioni implicite. Ogni azione deve essere controllata sul server per operazione."
 *
 * This is the INITIAL configurable model for T0/T1. Each operation maps to the
 * roles allowed to perform it; the RolesGuard enforces it server-side per route.
 * Adding a role or changing an assignment is a data change, not a code path —
 * and every check still happens here, on the server.
 */
export const PERMISSIONS: Record<string, readonly UserRole[]> = {
  // (tenants.bootstrap is @Public — no token exists yet; gated by ALLOW_TENANT_BOOTSTRAP)

  // Rooms (master data)
  'rooms.create': ['admin', 'duty_manager'],
  'rooms.list': ['admin', 'duty_manager', 'reception', 'housekeeping', 'accounting'],
  'rooms.update_cleaning': ['admin', 'housekeeping'], // housekeeping owns the cleaning axis
  'rooms.update_technical': ['admin', 'duty_manager'], // technical availability is a management decision

  // Reservations (commercial object)
  'reservations.create': ['admin', 'duty_manager', 'reception'],
  'reservations.list': ['admin', 'duty_manager', 'reception', 'accounting'],
  'reservations.get': ['admin', 'duty_manager', 'reception', 'accounting'],
  'reservations.update_state': ['admin', 'duty_manager', 'reception'],

  // Stays (physical object)
  'stays.create': ['admin', 'duty_manager', 'reception'], // open from a confirmed reservation
  'stays.list': ['admin', 'duty_manager', 'reception', 'housekeeping'],
  'stays.get': ['admin', 'duty_manager', 'reception', 'housekeeping'],
  'stays.update_state': ['admin', 'duty_manager', 'reception'], // check-in / check-out

  // Availability (read-only planning view)
  'availability.check': ['admin', 'duty_manager', 'reception'],

  // Business-date close (spec §3.3, FR-04-06, E2E-08) — a financial operation
  'close.run': ['admin', 'duty_manager', 'accounting'],
  'close.get': ['admin', 'duty_manager', 'reception', 'housekeeping', 'accounting'],

  // Operations (FR-17/19) — housekeeping sees and closes its own work
  'housekeeping.read': ['admin', 'duty_manager', 'reception', 'housekeeping'],
  'housekeeping.create': ['admin', 'duty_manager', 'reception', 'housekeeping'],
  'housekeeping.assign': ['admin', 'duty_manager'],
  'housekeeping.complete': ['admin', 'duty_manager', 'housekeeping'],
  'maintenance.read': ['admin', 'duty_manager', 'reception', 'housekeeping'],
  'maintenance.create': ['admin', 'duty_manager', 'reception', 'housekeeping'],
  'maintenance.update': ['admin', 'duty_manager', 'reception'],

  // Folio / cashiering (FR-05) — posting and taking money is front desk; closing is a shift responsibility
  'folios.open': ['admin', 'duty_manager', 'reception', 'accounting'],
  'folios.read': ['admin', 'duty_manager', 'reception', 'accounting'],
  'folios.post': ['admin', 'duty_manager', 'reception', 'accounting'],
  'folios.close': ['admin', 'duty_manager', 'accounting'],

  // Planning (FR-03) — the grid is operational, blocking inventory is a management call
  'planning.read': ['admin', 'duty_manager', 'reception', 'housekeeping'],
  'planning.block': ['admin', 'duty_manager'],

  // Rates (FR-06) — pricing changes are a management decision, quotes are front desk
  'rates.create': ['admin', 'duty_manager'],
  'rates.list': ['admin', 'duty_manager', 'reception'],
  'rates.deactivate': ['admin', 'duty_manager'],
  'rates.quote': ['admin', 'duty_manager', 'reception'],

  // Stay restrictions (FR-06-03) — revenue decisions are a management call
  'restrictions.read': ['admin', 'duty_manager', 'reception'],
  'restrictions.manage': ['admin', 'duty_manager'],

  // Calendar batch editing (FR-06-06) — a bulk revenue change is a management call
  'calendar.read': ['admin', 'duty_manager', 'reception'],
  'calendar.manage': ['admin', 'duty_manager'],

  // Distribution (FR-08) — pushing inventory to a channel is a management action
  'channels.push': ['admin', 'duty_manager'],
  'channels.read': ['admin', 'duty_manager', 'reception'],

  // Guest registry (T3.1, FR-11)
  'guests.read': ['admin', 'duty_manager', 'reception'],
  'guests.write': ['admin', 'duty_manager', 'reception'],
  'guests.erase': ['admin', 'duty_manager'],

  // Staff users (FR-25-02) — creating accounts is an administrator action;
  // reading the roster is also allowed to the duty manager.
  'users.read': ['admin', 'duty_manager'],
  'users.manage': ['admin'],

  // Organizations over properties (T4.3)
  'organization.read': ['admin', 'duty_manager'],
  'organization.manage': ['admin'],

  // Upselling (T3.6, FR-15)
  'upsells.read': ['admin', 'duty_manager', 'reception'],
  'upsells.sell': ['admin', 'duty_manager', 'reception'],
  'upsells.manage': ['admin', 'duty_manager'],

  // Group blocks / allotment (T3.7, FR-10-03/04) — contracts are a sales/management action
  "groups.read": ["admin", "duty_manager", "reception", "accounting"],
  "groups.manage": ["admin", "duty_manager"],
  "groups.pickup": ["admin", "duty_manager", "reception"],

  // Assisted RMS (T3.8, FR-07) — recommendations are read-only, never applied
  "revenue.read": ["admin", "duty_manager", "accounting"],
  "revenue.dismiss": ["admin", "duty_manager"],

  // Operational reports (T3.9, FR-17/22)
  "reports.operations": ["admin", "duty_manager", "accounting", "reception"],

  // Deterministic automation (T4.1, FR-23) — task-only actions, kill switch
  "automation.read": ["admin", "duty_manager"],
  "automation.manage": ["admin", "duty_manager"],
  "automation.run": ["admin", "duty_manager"],

  // Integration console (T4.2, FR-25-04/05/06) — keys and webhooks are admin actions
  "integrations.read": ["admin", "duty_manager", "accounting"],
  "integrations.manage": ["admin", "duty_manager"],

  // Read-only AI (T3.5, DEC-07b/DEC-08)
  'ai.read': ['admin', 'duty_manager', 'reception'],
  'ai.use': ['admin', 'duty_manager', 'reception'],

  // Guest inbox (T3.4, FR-12/14)
  'messages.read': ['admin', 'duty_manager', 'reception'],
  'messages.send': ['admin', 'duty_manager', 'reception'],

  // Guest portal requests (T3.3, FR-13)
  'requests.read': ['admin', 'duty_manager', 'reception'],
  'requests.resolve': ['admin', 'duty_manager', 'reception'],

  // Transactional email log (T2.7)
  'emails.read': ['admin', 'duty_manager'],

  // Analytics (T2.6) — commercial KPIs
  'analytics.read': ['admin', 'duty_manager', 'accounting'],

  // Accountant exports (DEC-06) — non-fiscal documents
  'reports.export': ['admin', 'duty_manager', 'accounting'],

  // Legacy migration console (X.4, E2E-15) — approving a cutover is an admin call
  "migration.read": ["admin", "duty_manager", "accounting"],
  "migration.manage": ["admin"],

  // Session (current user + tenant context)
  'me.get': ['admin', 'duty_manager', 'reception', 'housekeeping', 'accounting'],

  // Audit (append-only log)
  'audit.list': ['admin', 'duty_manager']
};

/** Permission key for a route handler, set via @RequirePermission. */
export const PERMISSION_KEY = 'resmart:permission';

/**
 * Permission keys a role holds, derived from the single PERMISSIONS map so the
 * shell can hide what the role cannot use (spec §2.2, UX-01). This is display
 * metadata only: every route still enforces its permission server-side.
 */
export function permissionsForRole(role: UserRole): string[] {
  return Object.entries(PERMISSIONS)
    .filter(([, roles]) => roles.includes(role))
    .map(([key]) => key)
    .sort();
}
