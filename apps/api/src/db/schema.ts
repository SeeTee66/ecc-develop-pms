import { sql } from 'drizzle-orm';
import { bigint, boolean, date, index, integer, jsonb, pgTable, primaryKey, smallint, text, timestamp, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

/**
 * Drizzle schema — mirrors drizzle/0001_init.sql and 0002_rbac_events.sql.
 * Keep the two in sync: after editing here, run `pnpm drizzle-kit generate`
 * and review the produced migration before committing.
 */

// ---------------------------------------------------------------------------
// Tenants (spec §3.1) — the isolation boundary; RLS is enforced on every table
// ---------------------------------------------------------------------------

export const tenants = pgTable('tenants', {
  id: uuid('id').primaryKey().defaultRandom(),
  slug: text('slug').notNull(), // public booking URL segment; unique index in 0012
  name: text('name').notNull(),
  timezone: text('timezone').notNull().default('Europe/Rome'), // IANA, validated in domain
  currency: text('currency').notNull().default('EUR'), // ISO-4217
  businessDate: text('business_date').notNull().default('1970-01-01'), // property-local YYYY-MM-DD (spec §5, DEC-05); app-managed
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});

// ---------------------------------------------------------------------------
// Users (spec §2.2) — roles are a configurable model, checked server-side per operation
// ---------------------------------------------------------------------------

export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    name: text('name').notNull(),
    role: text('role') // 'admin' | 'duty_manager' | 'reception' | 'housekeeping' | 'accounting'
      .notNull()
      .$type<import('@resmart/contracts').UserRole>(),
    passwordHash: text('password_hash').notNull(), // bcrypt; never returned by any endpoint
    /** Account lifecycle (FR-25-02). A disabled account cannot log in and loses its tokens. */
    status: text('status').notNull().default('active').$type<import('@resmart/contracts').UserStatus>(),
    disabledAt: timestamp('disabled_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [unique('users_email_unique').on(t.email)]
);

/**
 * Login sessions (FR-25-02, NFR-02). One row per login; the JWT carries the
 * session id (`sid`), and the guard refuses a token whose row is missing,
 * revoked or expired — so logout and deactivation take effect immediately on
 * every API instance, with PostgreSQL as the only store. Expired rows are
 * pruned at login; revoked rows stay as evidence.
 */
export const googleFeeds = pgTable(
  'google_feeds',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    propertyId: text('property_id').notNull(),
    label: text('label').notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    lastFetchedAt: timestamp('last_fetched_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' })
  },
  (t) => [unique('google_feeds_property_uniq').on(t.tenantId, t.propertyId)]
);

export const icalFeeds = pgTable(
  'ical_feeds',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    roomId: uuid('room_id').references(() => rooms.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    label: text('label').notNull(),
    url: text('url'),
    tokenHash: text('token_hash').unique(),
    lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }),
    lastStatus: text('last_status'),
    lastError: text('last_error'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' })
  },
  (t) => [index('ical_feeds_tenant_idx').on(t.tenantId, t.kind)]
);

export const icalEvents = pgTable(
  'ical_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    feedId: uuid('feed_id')
      .notNull()
      .references(() => icalFeeds.id, { onDelete: 'cascade' }),
    uid: text('uid').notNull(),
    dateFrom: date('date_from', { mode: 'string' }).notNull(),
    dateTo: date('date_to', { mode: 'string' }).notNull(),
    summary: text('summary').notNull().default(''),
    blockId: uuid('block_id').references(() => roomDateBlocks.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [index('ical_events_feed_idx').on(t.feedId)]
);

export const userMfa = pgTable('user_mfa', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'cascade' }),
  secretEnc: text('secret_enc').notNull(),
  enabledAt: timestamp('enabled_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});

export const userRecoveryCodes = pgTable(
  'user_recovery_codes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    codeHash: text('code_hash').notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [index('user_recovery_codes_user_idx').on(t.userId)]
);

export const userSessions = pgTable(
  'user_sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    issuedAt: timestamp('issued_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true })
  },
  (t) => [index('user_sessions_user_idx').on(t.userId, t.issuedAt)]
  );

/**
 * Staff invitations (FR-25-02). The administrator invites a colleague instead of
 * choosing a password for them: the invite carries the role, expires, is single
 * use and keeps only the SHA-256 of the token. Accepted/revoked rows stay as
 * evidence; one live invite per (tenant, email) is enforced by a partial index.
 */
export const userInvites = pgTable(
  'user_invites',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    name: text('name').notNull(),
    role: text('role').notNull().$type<import('@resmart/contracts').UserRole>(),
    tokenHash: text('token_hash').notNull(), // sha256(token); the token itself is never stored
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [uniqueIndex('user_invites_pending_unique').on(t.tenantId, t.email).where(sql`accepted_at is null and revoked_at is null`)]
);

// ---------------------------------------------------------------------------
// Rooms (spec §3.2) — two independent state axes, both mandatory
// ---------------------------------------------------------------------------

export const rooms = pgTable(
  'rooms',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    baseRateMinor: integer('base_rate_minor').notNull(), // minor units (cents)
    baseRateCurrency: text('base_rate_currency').notNull(), // ISO-4217
    cleaningState: text('cleaning_state') // 'dirty' | 'in_cleaning' | 'clean' | 'inspected'
      .notNull()
      .$type<import('@resmart/contracts').CleaningState>(),
    technicalState: text('technical_state') // 'available' | 'out_of_service' | 'out_of_inventory'
      .notNull()
      .$type<import('@resmart/contracts').TechnicalState>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [index('rooms_tenant_idx').on(t.tenantId)]
);

// ---------------------------------------------------------------------------
// Reservations (spec §3.2) — the commercial object; 5 states
// ---------------------------------------------------------------------------

export const reservations = pgTable(
  'reservations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    roomId: uuid('room_id')
      .notNull()
      .references(() => rooms.id, { onDelete: 'restrict' }),
    guestName: text('guest_name').notNull(),
    guestId: uuid('guest_id'), // PII minimization: no document numbers in T0
    portalToken: uuid('portal_token').notNull().defaultRandom(),
    arrivalTime: text('arrival_time'), // 'HH:MM', guest-declared
    guestNotes: text('guest_notes'),
    checkIn: date('check_in', { mode: 'string' }).notNull(), // YYYY-MM-DD, property-local
    checkOut: date('check_out', { mode: 'string' }).notNull(), // exclusive night boundary
    state: text('state') // provisional | confirmed | cancelled | no_show | completed
      .notNull()
      .$type<import('@resmart/contracts').ReservationState>(),
    totalMinor: integer('total_minor'), // price snapshot at creation; immutable afterwards
    subtotalMinor: integer('subtotal_minor'), // nightly sum before adjustments (FR-06-04)
    cancellationCode: text('cancellation_code'), // e.g. 'flex7'; snapshotted at sale time
    cancellationDeadline: date('cancellation_deadline', { mode: 'string' }),
    cancellationPenaltyMinor: integer('cancellation_penalty_minor'),
    groupBlockId: uuid("group_block_id"), // picked up from a group block (T3.7); FK in 0022
    currency: text('currency'), // ISO-4217 of the snapshot
    source: text('source').notNull().default('direct'), // channel that originated the booking (T2.2c)
    externalRef: text('external_ref'), // partner's own identifier; unique per (tenant, source)
    pricedAt: timestamp('priced_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    index('reservations_tenant_idx').on(t.tenantId),
    index('reservations_room_dates_idx').on(t.roomId, t.checkIn, t.checkOut),
    uniqueIndex('reservations_channel_ref_uniq')
      .on(t.tenantId, t.source, t.externalRef)
      .where(sql`external_ref is not null`)
  ]
);

// ---------------------------------------------------------------------------
// Reservation price nights (T1.2) — append-only snapshot, one row per night
// ---------------------------------------------------------------------------

export const reservationRateNights = pgTable(
  'reservation_rate_nights',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    reservationId: uuid('reservation_id')
      .notNull()
      .references(() => reservations.id, { onDelete: 'cascade' }),
    stayDate: date('stay_date', { mode: 'string' }).notNull(),
    amountMinor: integer('amount_minor').notNull(),
    currency: text('currency').notNull(),
    planId: uuid('plan_id').references(() => ratePlans.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    unique('reservation_rate_nights_unique_night').on(t.reservationId, t.stayDate),
    index('reservation_rate_nights_reservation_idx').on(t.reservationId, t.stayDate),
    index('reservation_rate_nights_tenant_idx').on(t.tenantId)
  ]
);

// ---------------------------------------------------------------------------
// Stays (spec §3.2) — the physical object; 3 states, distinct from reservations
// ---------------------------------------------------------------------------

export const stays = pgTable(
  'stays',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    reservationId: uuid('reservation_id')
      .notNull()
      .references(() => reservations.id, { onDelete: 'restrict' }),
    roomId: uuid('room_id')
      .notNull()
      .references(() => rooms.id, { onDelete: 'restrict' }), // denormalized for planning queries
    checkIn: date('check_in', { mode: 'string' }).notNull(), // inherited from the reservation
    checkOut: date('check_out', { mode: 'string' }).notNull(), // inherited from the reservation
    state: text('state') // 'awaiting' | 'in_house' | 'finished'
      .notNull()
      .$type<import('@resmart/contracts').StayState>(),
    checkInAt: timestamp('check_in_at', { withTimezone: true }), // set at check-in
    checkOutAt: timestamp('check_out_at', { withTimezone: true }), // set at check-out
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [index('stays_tenant_idx').on(t.tenantId), index('stays_reservation_idx').on(t.reservationId)]
);

// ---------------------------------------------------------------------------
// Planning blocks (T1.3, FR-03-03) — inventory removed from sale
// ---------------------------------------------------------------------------

export const roomDateBlocks = pgTable(
  'room_date_blocks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    roomId: uuid('room_id')
      .notNull()
      .references(() => rooms.id, { onDelete: 'cascade' }),
    dateFrom: date('date_from', { mode: 'string' }).notNull(),
    dateTo: date('date_to', { mode: 'string' }).notNull(),
    reason: text('reason').notNull(),
    groupBlockId: uuid("group_block_id"), // group allocation (T3.7); FK in 0022
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    releasedAt: timestamp('released_at', { withTimezone: true }),
    releasedBy: uuid('released_by').references(() => users.id, { onDelete: 'set null' }),
    releaseReason: text('release_reason')
  },
  (t) => [index('room_date_blocks_room_idx').on(t.roomId, t.dateFrom, t.dateTo), index('room_date_blocks_tenant_idx').on(t.tenantId)]
);

// ---------------------------------------------------------------------------
// Folio and cashiering (T1.4, FR-05) — one folio per stay, append-only ledger
// ---------------------------------------------------------------------------

export const folios = pgTable(
  'folios',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    stayId: uuid('stay_id')
      .notNull()
      .references(() => stays.id, { onDelete: 'cascade' }),
    reservationId: uuid('reservation_id')
      .notNull()
      .references(() => reservations.id, { onDelete: 'restrict' }),
    currency: text('currency').notNull(),
    status: text('status')
      .notNull()
      .default('open')
      .$type<import('@resmart/contracts').FolioStatus>(),
    openedAt: timestamp('opened_at', { withTimezone: true }).notNull().defaultNow(),
    openedBy: uuid('opened_by').references(() => users.id, { onDelete: 'set null' }),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    closedBy: uuid('closed_by').references(() => users.id, { onDelete: 'set null' }),
    closeReason: text('close_reason')
  },
  (t) => [unique('folios_one_per_stay').on(t.stayId), index('folios_tenant_idx').on(t.tenantId)]
);

export const folioMovements = pgTable(
  'folio_movements',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    folioId: uuid('folio_id')
      .notNull()
      .references(() => folios.id, { onDelete: 'cascade' }),
    movementType: text('movement_type')
      .notNull()
      .$type<import('@resmart/contracts').FolioMovementType>(),
    source: text('source').notNull().$type<import('@resmart/contracts').FolioMovementSource>(),
    description: text('description').notNull(),
    amountMinor: integer('amount_minor').notNull(),
    currency: text('currency').notNull(),
    stayDate: date('stay_date', { mode: 'string' }),
    businessDate: date('business_date', { mode: 'string' }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    index('folio_movements_folio_idx').on(t.folioId, t.createdAt),
    index('folio_movements_tenant_idx').on(t.tenantId)
  ]
);

// ---------------------------------------------------------------------------
// Operational tasks (T1.5, FR-19) — housekeeping and maintenance work items
// ---------------------------------------------------------------------------

export const tasks = pgTable(
  'tasks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    roomId: uuid('room_id')
      .notNull()
      .references(() => rooms.id, { onDelete: 'cascade' }),
    stayId: uuid('stay_id').references(() => stays.id, { onDelete: 'set null' }),
    taskType: text('task_type').notNull().$type<import('@resmart/contracts').TaskType>(),
    state: text('state').notNull().default('pending').$type<import('@resmart/contracts').TaskState>(),
    origin: text('origin').notNull().default('manual').$type<import('@resmart/contracts').TaskOrigin>(),
    title: text('title').notNull(),
    assignedTo: uuid('assigned_to').references(() => users.id, { onDelete: 'set null' }),
    notes: text('notes'),
    dueDate: date('due_date', { mode: 'string' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp('completed_at', { withTimezone: true })
  },
  (t) => [index('tasks_tenant_state_idx').on(t.tenantId, t.state), index('tasks_room_idx').on(t.roomId, t.createdAt)]
);

// ---------------------------------------------------------------------------
// Maintenance tickets (T1.6, FR-18) — defects with priority and a resolution cycle
// ---------------------------------------------------------------------------

export const maintenanceTickets = pgTable(
  'maintenance_tickets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    roomId: uuid('room_id').references(() => rooms.id, { onDelete: 'set null' }),
    title: text('title').notNull(),
    description: text('description').notNull(),
    priority: smallint('priority').notNull().default(2).$type<1 | 2 | 3>(),
    state: text('state').notNull().default('open').$type<import('@resmart/contracts').MaintenanceState>(),
    reportedBy: uuid('reported_by').references(() => users.id, { onDelete: 'set null' }),
    assignedTo: uuid('assigned_to').references(() => users.id, { onDelete: 'set null' }),
    resolution: text('resolution'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    resolvedAt: timestamp('resolved_at', { withTimezone: true })
  },
  (t) => [
    index('maintenance_tickets_tenant_state_idx').on(t.tenantId, t.state, t.priority),
    index('maintenance_tickets_room_idx').on(t.roomId, t.createdAt)
  ]
);

// ---------------------------------------------------------------------------
// Public booking engine (T2.1, FR-09) — holds and idempotency
// ---------------------------------------------------------------------------

export const bookingHolds = pgTable(
  'booking_holds',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    roomId: uuid('room_id')
      .notNull()
      .references(() => rooms.id, { onDelete: 'cascade' }),
    checkIn: date('check_in', { mode: 'string' }).notNull(),
    checkOut: date('check_out', { mode: 'string' }).notNull(),
    token: text('token').notNull().unique(),
    guestName: text('guest_name').notNull(),
    guestEmail: text('guest_email').notNull(),
    state: text('state').notNull().default('active').$type<import('@resmart/contracts').HoldState>(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    totalMinor: integer('total_minor').notNull(), // price quoted at hold time
    subtotalMinor: integer('subtotal_minor').notNull().default(0), // nightly sum before adjustments
    quoteAdjustments: jsonb('quote_adjustments').notNull().default([]).$type<{ adjustmentId: string; name: string; kind: import('@resmart/contracts').AdjustmentKind; nights: number; perNightMinor: number; percent: number | null; amountMinor: number; detail: string }[]>(),
    currency: text('currency').notNull(),
    quoteNights: jsonb('quote_nights').notNull().$type<{ date: string; amountMinor: number; planId: string | null }[]>(),
    reservationId: uuid('reservation_id').references(() => reservations.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    consumedAt: timestamp('consumed_at', { withTimezone: true })
  },
  (t) => [index('booking_holds_lookup_idx').on(t.tenantId, t.roomId, t.state, t.expiresAt)]
);

export const bookingIdempotency = pgTable(
  'booking_idempotency',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    idempotencyKey: text('idempotency_key').notNull(),
    reservationId: uuid('reservation_id')
      .notNull()
      .references(() => reservations.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.idempotencyKey] })]
);

// ---------------------------------------------------------------------------
// Payments (T2.3, DEC-03a/04) — provider intents mirrored locally
// ---------------------------------------------------------------------------

export const payments = pgTable(
  'payments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    reservationId: uuid('reservation_id')
      .notNull()
      .references(() => reservations.id, { onDelete: 'cascade' }),
    provider: text('provider').notNull().$type<'sandbox' | 'stripe'>(),
    providerRef: text('provider_ref').notNull(),
    kind: text('kind').notNull().$type<'deposit' | 'balance'>(),
    amountMinor: integer('amount_minor').notNull(),
    currency: text('currency').notNull(),
    status: text('status')
      .notNull()
      .default('pending')
      .$type<import('@resmart/contracts').PaymentStatus>(),
    clientSecret: text('client_secret'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    paidAt: timestamp('paid_at', { withTimezone: true })
  },
  (t) => [
    unique('payments_provider_ref_unique').on(t.provider, t.providerRef),
    index('payments_reservation_idx').on(t.reservationId, t.status),
    index('payments_tenant_idx').on(t.tenantId)
  ]
);

export const paymentEvents = pgTable(
  'payment_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    provider: text('provider').notNull(),
    eventId: text('event_id').notNull(),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [unique('payment_events_unique').on(t.provider, t.eventId)]
);

// ---------------------------------------------------------------------------
// Channel manager outbound ARI (T2.2, DEC-03b)
// ---------------------------------------------------------------------------

export const channelPushes = pgTable(
  'channel_pushes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    roomId: uuid('room_id')
      .notNull()
      .references(() => rooms.id, { onDelete: 'cascade' }),
    provider: text('provider').notNull().$type<'siteminder_sandbox' | 'siteminder'>(),
    stayDate: date('stay_date', { mode: 'string' }).notNull(),
    available: boolean('available').notNull(),
    rateMinor: integer('rate_minor'),
    currency: text('currency'),
    status: text('status').notNull().$type<'accepted' | 'rejected'>(),
    providerRef: text('provider_ref'),
    error: text('error'),
    pushedAt: timestamp('pushed_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [index('channel_pushes_lookup_idx').on(t.tenantId, t.stayDate), index('channel_pushes_room_idx').on(t.roomId, t.stayDate)]
);

// ---------------------------------------------------------------------------
// Guest registry (T3.1, FR-11) — GDPR-aware: anonymisation keeps the stay history
// but removes the identity.
// ---------------------------------------------------------------------------

export const guests = pgTable(
  'guests',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    firstName: text('first_name').notNull(),
    lastName: text('last_name').notNull(),
    email: text('email'),
    phone: text('phone'),
    language: text('language').notNull().default('it'),
    notes: text('notes'),
    marketingConsent: boolean('marketing_consent').notNull().default(false),
    consentSource: text('consent_source'),
    consentAt: timestamp('consent_at', { withTimezone: true }),
    anonymisedAt: timestamp('anonymised_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('guests_email_uniq').on(t.tenantId, sql`lower(${t.email})`),
    index('guests_name_idx').on(t.tenantId, t.lastName, t.firstName)
  ]
);

// ---------------------------------------------------------------------------
// Organizations over properties (T4.3, DEC-19/20/21/22, option B)
// ---------------------------------------------------------------------------

export const organizations = pgTable('organizations', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});

export const organizationMembers = pgTable(
  'organization_members',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').notNull().$type<'org_admin' | 'org_viewer'>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [uniqueIndex('organization_members_uniq').on(t.organizationId, t.userId)]
);

export const propertyConsentCodes = pgTable('property_consent_codes', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'cascade' }),
  codeHash: text('code_hash').notNull(),
  issuedBy: uuid('issued_by').references(() => users.id, { onDelete: 'set null' }),
  issuedAt: timestamp('issued_at', { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  usedAt: timestamp('used_at', { withTimezone: true })
});

export const propertyGrants = pgTable(
  'property_grants',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    grantedBy: uuid('granted_by').references(() => users.id, { onDelete: 'set null' }),
    grantedAt: timestamp('granted_at', { withTimezone: true }).notNull().defaultNow(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    revokedBy: uuid('revoked_by').references(() => users.id, { onDelete: 'set null' })
  },
  (t) => [index('property_grants_tenant_idx').on(t.tenantId)]
);

// ---------------------------------------------------------------------------
// Upselling (T3.6, FR-15)
// ---------------------------------------------------------------------------

export const upsellOffers = pgTable(
  'upsell_offers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    description: text('description'),
    priceMinor: integer('price_minor').notNull(),
    currency: text('currency').notNull(),
    active: boolean('active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    deactivatedAt: timestamp('deactivated_at', { withTimezone: true })
  },
  (t) => [uniqueIndex('upsell_offers_name_uniq').on(t.tenantId, sql`lower(${t.name})`), index('upsell_offers_active_idx').on(t.tenantId, t.active)]
);

export const upsellSales = pgTable(
  'upsell_sales',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    stayId: uuid('stay_id')
      .notNull()
      .references(() => stays.id, { onDelete: 'cascade' }),
    offerId: uuid('offer_id')
      .notNull()
      .references(() => upsellOffers.id, { onDelete: 'restrict' }),
    folioMovementId: uuid('folio_movement_id')
      .notNull()
      .references(() => folioMovements.id, { onDelete: 'cascade' }),
    priceMinor: integer('price_minor').notNull(),
    currency: text('currency').notNull(),
    soldBy: uuid('sold_by').references(() => users.id, { onDelete: 'set null' }),
    soldAt: timestamp('sold_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [uniqueIndex('upsell_sales_once').on(t.tenantId, t.stayId, t.offerId)]
);

// ---------------------------------------------------------------------------
// Read-only AI suggestions (T3.5, DEC-07b/DEC-08)
// ---------------------------------------------------------------------------

export const aiSuggestions = pgTable(
  'ai_suggestions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    reservationId: uuid('reservation_id').references(() => reservations.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull().$type<'summary' | 'reply_draft'>(),
    provider: text('provider').notNull().$type<'sandbox' | 'openai'>(),
    status: text('status').notNull().$type<'generated' | 'fallback' | 'failed'>(),
    content: text('content').notNull(),
    inputHash: text('input_hash').notNull(),
    latencyMs: integer('latency_ms'),
    createdBy: uuid('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [index('ai_suggestions_lookup_idx').on(t.tenantId, t.reservationId, t.createdAt)]
);

// ---------------------------------------------------------------------------
// Guest requests from the portal (T3.3, FR-13)
// ---------------------------------------------------------------------------

export const guestRequests = pgTable(
  'guest_requests',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    reservationId: uuid('reservation_id')
      .notNull()
      .references(() => reservations.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull().$type<'late_checkin' | 'extra_bed' | 'crib' | 'transfer' | 'other'>(),
    note: text('note'),
    status: text('status').notNull().default('open').$type<'open' | 'done' | 'declined'>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    resolvedAt: timestamp('resolved_at', { withTimezone: true })
  },
  (t) => [index('guest_requests_reservation_idx').on(t.reservationId, t.createdAt), index('guest_requests_open_idx').on(t.tenantId, t.status)]
);

// ---------------------------------------------------------------------------
// Transactional email log (T2.7, DEC-03c)
// ---------------------------------------------------------------------------

export const emailLog = pgTable(
  'email_log',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    reservationId: uuid('reservation_id').references(() => reservations.id, { onDelete: 'cascade' }),
    recipient: text('recipient').notNull(),
    subject: text('subject').notNull(),
    body: text('body'),
    provider: text('provider').notNull().$type<'sandbox' | 'resend'>(),
    status: text('status').notNull().$type<'recorded' | 'sent' | 'failed' | 'suppressed'>(),
    providerRef: text('provider_ref'),
    error: text('error'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [index('email_log_lookup_idx').on(t.tenantId, t.createdAt)]
);

// ---------------------------------------------------------------------------
// Connector health and pause (FR-25-06) — per-tenant switches for outbound adapters
// ---------------------------------------------------------------------------
// The integration console reports each adapter from its own log and can pause the
// outward-only ones. Only pausable connectors are stored: an absent row is enabled.

export const connectorStates = pgTable(
  'connector_states',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    connector: text('connector').notNull().$type<'siteminder_ari' | 'resend_email' | 'openai_ai'>(),
    enabled: boolean('enabled').notNull().default(true),
    reason: text('reason'),
    updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [unique('connector_states_tenant_connector_unique').on(t.tenantId, t.connector)]
);

// ---------------------------------------------------------------------------
// Audit (spec §3.2) — append-only; mandatory for state changes and financial ops
// ---------------------------------------------------------------------------

export const auditLog = pgTable(
  'audit_log',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    entityType: text('entity_type').notNull(), // 'room' | 'reservation' | 'stay' | ...
    entityId: uuid('entity_id').notNull(),
    action: text('action').notNull(), // e.g. 'reservation.confirmed'
    reason: text('reason'), // mandatory for non-forward moves and terminal states
    actorId: uuid('actor_id').references(() => users.id, { onDelete: 'set null' }), // null = system
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [index('audit_tenant_idx').on(t.tenantId), index('audit_entity_idx').on(t.entityType, t.entityId)]
);

// ---------------------------------------------------------------------------
// Outbox (spec §3.3) — events written in the same transaction as the change;
// a publisher drains it later. Duplicates must not corrupt state (version is unique).
// ---------------------------------------------------------------------------

export const outbox = pgTable(
  'outbox',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    eventType: text('event_type').notNull(), // e.g. 'reservation.confirmed'
    aggregateId: uuid('aggregate_id').notNull(), // the entity that changed
    version: integer('version').notNull(), // per-aggregate monotonic counter
    payload: jsonb('payload'), // minimal, no PII (spec §3.3)
    correlationId: uuid('correlation_id'), // links related events (e.g. stay + reservation)
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
    publishedAt: timestamp('published_at', { withTimezone: true }) // null = not yet published
  },
  (t) => [unique('outbox_aggregate_version_unique').on(t.aggregateId, t.version), index('outbox_unpublished_idx').on(t.publishedAt)]
);

// ---------------------------------------------------------------------------
// Business-date close (spec §3.3, FR-04-06, E2E-08) — checkpoint + posted room nights
// ---------------------------------------------------------------------------

export const businessDateCloses = pgTable('business_date_closes', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  businessDate: text('business_date').notNull(), // property-local YYYY-MM-DD
  state: text('state', { enum: ['running', 'closed'] }).notNull(),
  step: text('step', { enum: ['prerequisites', 'room_nights', 'reconciliation', 'advance'] })
    .notNull() // the NEXT step to execute — resume checkpoint
    .default('prerequisites'),
  postedNights: integer('posted_nights').notNull().default(0),
  error: text('error'),
  startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
  closedAt: timestamp('closed_at', { withTimezone: true })
}, (t) => [unique('close_tenant_date_unique').on(t.tenantId, t.businessDate)]);

/** Posted room nights (DEC-13: the T0 "movements") — immutable once posted; the dedupe key makes resumes idempotent. */
export const businessDateRoomNights = pgTable('business_date_room_nights', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  roomId: uuid('room_id').notNull().references(() => rooms.id, { onDelete: 'cascade' }),
  stayId: uuid('stay_id').notNull().references(() => stays.id, { onDelete: 'cascade' }),
  businessDate: text('business_date').notNull(),
  postedAt: timestamp('posted_at', { withTimezone: true }).notNull().defaultNow()
}, (t) => [unique('room_night_tenant_date_stay_unique').on(t.tenantId, t.businessDate, t.stayId)]);

// ---------------------------------------------------------------------------
// Rate plans (spec §4.06, FR-06-01/02/05) — deterministic nightly pricing
// ---------------------------------------------------------------------------

export const ratePlans = pgTable(
  'rate_plans',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    roomId: uuid('room_id').references(() => rooms.id, { onDelete: 'cascade' }), // null = whole property
    name: text('name').notNull(),
    amountMinor: integer('amount_minor'), // flat amount in minor units; null when the plan is derived (FR-06-02)
    basePlanId: uuid('base_plan_id'), // self reference; the FK lives in 0032
    derivationKind: text('derivation_kind').$type<import('@resmart/contracts').DerivationKind>(), // fixed | percent
    derivationValue: integer('derivation_value'), // minor units when fixed, signed percent when percent
    rounding: text('rounding').notNull().default('none').$type<import('@resmart/contracts').RoundingMode>(),
    currency: text('currency').notNull().default('EUR'),
    validFrom: date('valid_from', { mode: 'string' }).notNull(),
    validTo: date('valid_to', { mode: 'string' }).notNull(),
    daysOfWeek: smallint('days_of_week').array(), // 0 = Sunday .. 6 = Saturday; null = every day
    priority: integer('priority').notNull().default(0),
    minRateMinor: integer('min_rate_minor'),
    maxRateMinor: integer('max_rate_minor'),
    deactivatedAt: timestamp('deactivated_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [index('rate_plans_tenant_idx').on(t.tenantId), index('rate_plans_room_idx').on(t.roomId, t.validFrom, t.validTo)]
);

// ---------------------------------------------------------------------------
// Rate adjustments (FR-06-04) — non-fiscal supplements and discounts.
// A rule declares its own conditions (window, days, minimum stay) and is
// applied by the single quote loader; the quote exposes one line per rule so
// the total is always explainable. Taxes are explicitly out of scope (B.6).
// ---------------------------------------------------------------------------

export const rateAdjustments = pgTable(
  'rate_adjustments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    roomId: uuid('room_id').references(() => rooms.id, { onDelete: 'cascade' }), // null = whole property
    name: text('name').notNull(),
    kind: text('kind').notNull().$type<import('@resmart/contracts').AdjustmentKind>(), // occupancy_supplement | discount
    validFrom: date('valid_from', { mode: 'string' }).notNull(),
    validTo: date('valid_to', { mode: 'string' }).notNull(),
    daysOfWeek: smallint('days_of_week').array(),
    minNights: integer('min_nights'),
    percent: integer('percent'), // discount percentage of the eligible subtotal
    amountMinor: integer('amount_minor'), // discount fixed amount per eligible night
    includedOccupancy: integer('included_occupancy'), // people already included in the rate
    extraPersonMinor: integer('extra_person_minor'), // price per extra person/night
    maxOccupancy: integer('max_occupancy'),
    priority: integer('priority').notNull().default(0),
    deactivatedAt: timestamp('deactivated_at', { withTimezone: true }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [index('rate_adjustments_tenant_idx').on(t.tenantId), index('rate_adjustments_room_idx').on(t.roomId, t.validFrom, t.validTo)]
);

// Append-only snapshot of the lines actually applied to a reservation.
export const reservationPriceAdjustments = pgTable(
  'reservation_price_adjustments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    reservationId: uuid('reservation_id')
      .notNull()
      .references(() => reservations.id, { onDelete: 'cascade' }),
    adjustmentId: uuid('adjustment_id').references(() => rateAdjustments.id, { onDelete: 'set null' }),
    name: text('name').notNull(),
    kind: text('kind').notNull().$type<import('@resmart/contracts').AdjustmentKind>(),
    nights: integer('nights').notNull(),
    perNightMinor: integer('per_night_minor').notNull(),
    percent: integer('percent'),
    amountMinor: integer('amount_minor').notNull(), // signed
    detail: text('detail').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [index('reservation_price_adjustments_res_idx').on(t.reservationId)]
);

// ---------------------------------------------------------------------------
// Calendar rates (FR-06-06) — explicit per-night price edited in batch.
// A calendar row is a layer above plans, not a plan: one row per stay date and
// scope (null room = whole property); a room row beats a property row, and both
// beat any plan. That keeps "why does this night cost X" answerable.
// ---------------------------------------------------------------------------

export const dateRates = pgTable(
  'date_rates',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    roomId: uuid('room_id').references(() => rooms.id, { onDelete: 'cascade' }), // null = whole property
    stayDate: date('stay_date', { mode: 'string' }).notNull(),
    amountMinor: integer('amount_minor').notNull(),
    currency: text('currency').notNull().default('EUR'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('date_rates_scope_uniq').on(
      t.tenantId,
      t.stayDate,
      sql`coalesce(${t.roomId}, '00000000-0000-0000-0000-000000000000'::uuid)`
    ),
    index('date_rates_tenant_date_idx').on(t.tenantId, t.stayDate)
  ]
);

// ---------------------------------------------------------------------------
// Stay restrictions (FR-06-03/05) — one row per stay date + room scope
// (null = property) + channel; the most specific applicable row wins whole.
// The coalesce-based unique index makes "one row per scope/date/channel" true
// even though `room_id` is nullable (NULL never equals NULL in a plain unique).
// ---------------------------------------------------------------------------

export const dateRestrictions = pgTable(
  'date_restrictions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    roomId: uuid('room_id').references(() => rooms.id, { onDelete: 'cascade' }), // null = whole property
    stayDate: date('stay_date', { mode: 'string' }).notNull(),
    channel: text('channel')
      .notNull()
      .default('all')
      .$type<import('@resmart/contracts').RestrictionChannel>(),
    stopSell: boolean('stop_sell').notNull().default(false),
    minStay: integer('min_stay'),
    maxStay: integer('max_stay'),
    closedToArrival: boolean('closed_to_arrival').notNull().default(false),
    closedToDeparture: boolean('closed_to_departure').notNull().default(false),
    minAdvanceDays: integer('min_advance_days'),
    maxAdvanceDays: integer('max_advance_days'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('date_restrictions_scope_uniq').on(
      t.tenantId,
      t.stayDate,
      t.channel,
      sql`coalesce(${t.roomId}, '00000000-0000-0000-0000-000000000000'::uuid)`
    ),
    index('date_restrictions_tenant_date_idx').on(t.tenantId, t.stayDate)
  ]
);

// ---------------------------------------------------------------------------
// Row types (used by services)
// ---------------------------------------------------------------------------

export type TenantRow = typeof tenants.$inferSelect;
export type UserRow = typeof users.$inferSelect;
export type RoomRow = typeof rooms.$inferSelect;
export type ReservationRow = typeof reservations.$inferSelect;
export type StayRow = typeof stays.$inferSelect;
export type AuditLogRow = typeof auditLog.$inferSelect;
export type OutboxRow = typeof outbox.$inferSelect;
export type BusinessDateCloseRow = typeof businessDateCloses.$inferSelect;
export type BusinessDateRoomNightRow = typeof businessDateRoomNights.$inferSelect;
export type RatePlanRow = typeof ratePlans.$inferSelect;
export type RateAdjustmentRow = typeof rateAdjustments.$inferSelect;
export type ReservationPriceAdjustmentRow = typeof reservationPriceAdjustments.$inferSelect;
export type ReservationRateNightRow = typeof reservationRateNights.$inferSelect;
export type RoomDateBlockRow = typeof roomDateBlocks.$inferSelect;
export type FolioRow = typeof folios.$inferSelect;
export type FolioMovementRow = typeof folioMovements.$inferSelect;
export type TaskRow = typeof tasks.$inferSelect;
export type MaintenanceTicketRow = typeof maintenanceTickets.$inferSelect;
export type BookingHoldRow = typeof bookingHolds.$inferSelect;
export type PaymentRow = typeof payments.$inferSelect;
export type ChannelPushRow = typeof channelPushes.$inferSelect;
export type EmailLogRow = typeof emailLog.$inferSelect;
export type ConnectorStateRow = typeof connectorStates.$inferSelect;
export type GuestRow = typeof guests.$inferSelect;
export type GuestRequestRow = typeof guestRequests.$inferSelect;
export type AiSuggestionRow = typeof aiSuggestions.$inferSelect;
export type UpsellOfferRow = typeof upsellOffers.$inferSelect;
export type UpsellSaleRow = typeof upsellSales.$inferSelect;
export type OrganizationRow = typeof organizations.$inferSelect;
export type PropertyGrantRow = typeof propertyGrants.$inferSelect;
export type DateRestrictionRow = typeof dateRestrictions.$inferSelect;
export type DateRateRow = typeof dateRates.$inferSelect;
export type GroupBlockRow = typeof groupBlocks.$inferSelect;
export type PricingSuggestionRow = typeof pricingSuggestions.$inferSelect;
export type RestrictionSuggestionRow = typeof restrictionSuggestions.$inferSelect;
export type AutomationRuleRow = typeof automationRules.$inferSelect;
export type AutomationRunRow = typeof automationRuns.$inferSelect;
export type AutomationSettingsRow = typeof automationSettings.$inferSelect;
export type ApiKeyRow = typeof apiKeys.$inferSelect;
export type WebhookEndpointRow = typeof webhookEndpoints.$inferSelect;
export type WebhookDeliveryRow = typeof webhookDeliveries.$inferSelect;
export type MigrationRunRow = typeof migrationRuns.$inferSelect;
export type IcalFeedRow = typeof icalFeeds.$inferSelect;
export type IcalEventRow = typeof icalEvents.$inferSelect;
export type GoogleFeedRow = typeof googleFeeds.$inferSelect;

// ---------------------------------------------------------------------------
// Group blocks / allotment (T3.7, FR-10-04) — a contract that holds inventory
// ---------------------------------------------------------------------------
// The contract lives in group_blocks; the inventory it holds is materialized
// as room_date_blocks rows tagged with group_block_id, so availability,
// planning, reservation creation and channel pushes keep a single source of
// "this night is not for sale". Picking a room up shrinks or releases those
// rows and creates a reservation: a night is never counted twice (QA-03).

export const groupBlocks = pgTable(
  "group_blocks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    companyName: text("company_name"),
    contactName: text("contact_name"),
    checkIn: date("check_in", { mode: "string" }).notNull(),
    checkOut: date("check_out", { mode: "string" }).notNull(),
    cutoffDate: date("cutoff_date", { mode: "string" }).notNull(),
    rateMinor: integer("rate_minor"),
    currency: text("currency").notNull(),
    status: text("status").notNull().$type<"open" | "released">(),
    notes: text("notes"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    releasedAt: timestamp("released_at", { withTimezone: true }),
    releaseReason: text("release_reason")
  },
  (t) => [index("group_blocks_tenant_idx").on(t.tenantId, t.checkIn), index("group_blocks_status_idx").on(t.tenantId, t.status)]
);

// ---------------------------------------------------------------------------
// Assisted RMS (T3.8, FR-07-01/03/04) — read-only price recommendations
// ---------------------------------------------------------------------------
// A suggestion is a stored, explainable recommendation. Nothing applies it:
// there is no endpoint that writes a rate from a suggestion (DEC-07b/DEC-08).

export const pricingSuggestions = pgTable(
  "pricing_suggestions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    roomId: uuid("room_id")
      .notNull()
      .references(() => rooms.id, { onDelete: "cascade" }),
    stayDate: date("stay_date", { mode: "string" }).notNull(),
    currentRateMinor: integer("current_rate_minor").notNull(),
    suggestedRateMinor: integer("suggested_rate_minor").notNull(),
    floorMinor: integer("floor_minor").notNull(),
    ceilingMinor: integer("ceiling_minor").notNull(),
    currency: text("currency").notNull(),
    occupancy: integer("occupancy_pct").notNull(),
    pickupNights: integer("pickup_nights").notNull(),
    rationale: text("rationale").notNull(),
    status: text("status").notNull().$type<"open" | "dismissed">(),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    dismissedAt: timestamp("dismissed_at", { withTimezone: true }),
    dismissedBy: uuid("dismissed_by").references(() => users.id, { onDelete: "set null" })
  },
  (t) => [
    uniqueIndex("pricing_suggestions_open_uniq")
      .on(t.tenantId, t.roomId, t.stayDate)
      .where(sql`status = $$open$$`),
    index("pricing_suggestions_window_idx").on(t.tenantId, t.stayDate)
  ]
);

// Restriction advice sits next to price advice and follows the same rule: it is
// stored so staff can read it and dismiss it, and there is no endpoint that
// writes a date_restrictions row from it (FR-07-04, DEC-07b/DEC-08, autonomy A1).

export const restrictionSuggestions = pgTable(
  "restriction_suggestions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    roomId: uuid("room_id")
      .notNull()
      .references(() => rooms.id, { onDelete: "cascade" }),
    stayDate: date("stay_date", { mode: "string" }).notNull(),
    currentMinStay: integer("current_min_stay"),
    suggestedMinStay: integer("suggested_min_stay").notNull(),
    occupancy: integer("occupancy_pct").notNull(),
    pickupNights: integer("pickup_nights").notNull(),
    rationale: text("rationale").notNull(),
    status: text("status").notNull().$type<"open" | "dismissed">(),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    dismissedAt: timestamp("dismissed_at", { withTimezone: true }),
    dismissedBy: uuid("dismissed_by").references(() => users.id, { onDelete: "set null" })
  },
  (t) => [
    uniqueIndex("restriction_suggestions_open_uniq")
      .on(t.tenantId, t.roomId, t.stayDate)
      .where(sql`status = $$open$$`),
    index("restriction_suggestions_window_idx").on(t.tenantId, t.stayDate)
  ]
);

// ---------------------------------------------------------------------------
// Deterministic automation engine (T4.1, FR-23) — rules, executions, kill switch
// ---------------------------------------------------------------------------
// Rules react to outbox events and may only create operational tasks: they never
// spend money, send messages or change prices (DEC-16, FR-23-04).

export const automationRules = pgTable(
  "automation_rules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    eventType: text("event_type").notNull(),
    /** FR-23-03: 'event' reacts to an outbox event, 'date_relative' to a calendar day derived from a reservation date. */
    triggerKind: text("trigger_kind").notNull().default("event").$type<"event" | "date_relative">(),
    /** Reservation date the relative trigger is anchored to (null for event rules). */
    anchor: text("anchor").$type<"arrival" | "departure" | null>(),
    /** Days from the anchor date (negative = before); the rule is due on anchor + offset. */
    offsetDays: integer("offset_days"),
    taskType: text("task_type").notNull().$type<import("@resmart/contracts").TaskType>(),
    title: text("title").notNull(),
    enabled: boolean("enabled").notNull().default(true),
    /** FR-23-09: max actions per property business day (null = unlimited). */
    maxRunsPerDay: integer("max_runs_per_day"),
    version: integer("version").notNull().default(1),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex("automation_rules_name_uniq").on(t.tenantId, sql`lower(${t.name})`),
    index("automation_rules_event_idx").on(t.tenantId, t.eventType, t.enabled),
    index("automation_rules_date_trigger_idx").on(t.tenantId, t.triggerKind, t.enabled)
  ]
);

export const automationRuns = pgTable(
  "automation_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    ruleId: uuid("rule_id")
      .notNull()
      .references(() => automationRules.id, { onDelete: "cascade" }),
    ruleVersion: integer("rule_version").notNull(),
    eventId: bigint("event_id", { mode: "number" }).notNull(),
    eventType: text("event_type").notNull(),
    aggregateId: uuid("aggregate_id").notNull(),
    // 'failed' = retry schedulato, 'dead' = tentativi esauriti (coda errori, FR-23-08).
    status: text("status").notNull().$type<"executed" | "skipped" | "failed" | "dead">(),
    detail: text("detail"),
    taskId: uuid("task_id").references(() => tasks.id, { onDelete: "set null" }),
    attempts: integer("attempts").notNull().default(1),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }),
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex("automation_runs_once").on(t.tenantId, t.ruleId, t.eventId),
    index("automation_runs_rule_idx").on(t.tenantId, t.ruleId, t.createdAt),
    index("automation_runs_retry_idx").on(t.tenantId, t.status, t.nextAttemptAt)
  ]
);

export const automationSettings = pgTable("automation_settings", {
  tenantId: uuid("tenant_id")
    .primaryKey()
    .references(() => tenants.id, { onDelete: "cascade" }),
  paused: boolean("paused").notNull().default(false),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
});


// ---------------------------------------------------------------------------
// Public API keys + outgoing webhooks (T4.2, FR-25-04/05/06)
// ---------------------------------------------------------------------------
// Keys are stored as hashes; the clear value is returned once at creation.
// Webhook secrets are encrypted at rest because the dispatcher must sign with
// them. Deliveries carry their own retry state and keep the original attempt
// when a replay is requested.

export const apiKeys = pgTable(
  'api_keys',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    prefix: text('prefix').notNull(),
    keyHash: text('key_hash').notNull(),
    scopes: text('scopes').array().notNull().$type<string[]>(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true })
  },
  (t) => [uniqueIndex('api_keys_hash_uniq').on(t.keyHash), index('api_keys_tenant_idx').on(t.tenantId, t.revokedAt)]
);

export const webhookEndpoints = pgTable(
  'webhook_endpoints',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    url: text('url').notNull(),
    description: text('description'),
    secretEncrypted: text('secret_encrypted').notNull(),
    secretHint: text('secret_hint').notNull(),
    events: text('events').array().notNull().$type<string[]>(),
    enabled: boolean('enabled').notNull().default(true),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    rotatedAt: timestamp('rotated_at', { withTimezone: true })
  },
  (t) => [unique('webhook_endpoints_url_uniq').on(t.tenantId, t.url), index('webhook_endpoints_tenant_idx').on(t.tenantId, t.enabled)]
);

export const webhookDeliveries = pgTable(
  'webhook_deliveries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    endpointId: uuid('endpoint_id')
      .notNull()
      .references(() => webhookEndpoints.id, { onDelete: 'cascade' }),
    eventId: bigint('event_id', { mode: 'number' }).notNull(),
    eventType: text('event_type').notNull(),
    aggregateId: uuid('aggregate_id').notNull(),
    payload: jsonb('payload').notNull(),
    status: text('status').notNull().$type<'pending' | 'delivered' | 'failed'>(),
    attempts: integer('attempts').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull().default(5),
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull().defaultNow(),
    responseStatus: integer('response_status'),
    lastError: text('last_error'),
    replayOf: uuid('replay_of'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    deliveredAt: timestamp('delivered_at', { withTimezone: true })
  },
  (t) => [
    uniqueIndex('webhook_deliveries_once')
      .on(t.endpointId, t.eventId)
      .where(sql`replay_of is null`),
    index('webhook_deliveries_pending_idx').on(t.tenantId, t.status, t.nextAttemptAt),
    index('webhook_deliveries_endpoint_idx').on(t.endpointId, t.createdAt)
  ]
);

export const apiIdempotency = pgTable(
  'api_idempotency',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    key: text('key').notNull(),
    requestHash: text('request_hash').notNull(),
    responseStatus: integer('response_status'),
    response: jsonb('response'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.key] }), index('api_idempotency_created_idx').on(t.tenantId, t.createdAt)]
);


// ---------------------------------------------------------------------------
// Legacy migration runs (X.4, E2E-15)
// ---------------------------------------------------------------------------
// A run is the evidence of an import DRY RUN: what the export declared, what the
// analysis found, and which differences would block the cutover. Approval is a
// gate on that evidence (DEC-23); the table never stores guest data.

export const migrationRuns = pgTable(
  'migration_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    sourceLabel: text('source_label').notNull(),
    format: text('format').notNull().$type<'resmart.legacy-export/1'>(),
    payloadSha256: text('payload_sha256').notNull(),
    status: text('status')
      .notNull()
      .default('dry_run')
      .$type<'dry_run' | 'approved' | 'applied'>(),
    blockingCount: integer('blocking_count').notNull().default(0),
    warningCount: integer('warning_count').notNull().default(0),
    summary: jsonb('summary').notNull(),
    issues: jsonb('issues').notNull(),
    reconciliation: jsonb('reconciliation').notNull(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    approvedBy: uuid('approved_by').references(() => users.id, { onDelete: 'set null' }),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    approvalNote: text('approval_note'),
    // APPLY phase (X.4b): the transactional write of the approved envelope.
    // A run is applied once; the counts are the evidence of what was created vs
    // reused, never guest PII. The payload itself is presented again at apply
    // time and must hash to payload_sha256.
    appliedBy: uuid('applied_by').references(() => users.id, { onDelete: 'set null' }),
    appliedAt: timestamp('applied_at', { withTimezone: true }),
    applyNote: text('apply_note'),
    appliedCounts: jsonb('applied_counts')
  },
  (t) => [index('migration_runs_tenant_idx').on(t.tenantId, t.createdAt)]
);

/** Tables subject to tenant RLS (everything except `tenants` itself). */
export const rlsTables = [rooms, reservations, stays, auditLog, outbox, users, businessDateCloses, businessDateRoomNights, ratePlans, reservationRateNights, roomDateBlocks, groupBlocks, pricingSuggestions, automationRules, automationRuns, automationSettings, apiKeys, webhookEndpoints, webhookDeliveries, apiIdempotency, folios, folioMovements, tasks, maintenanceTickets, bookingHolds, bookingIdempotency, payments, paymentEvents, channelPushes, emailLog, connectorStates, guests, guestRequests, aiSuggestions, upsellOffers, upsellSales, dateRestrictions, dateRates, migrationRuns, userMfa, userRecoveryCodes, icalFeeds, icalEvents, googleFeeds] as const;

/** SQL fragment for the RLS policy: current tenant from a GUC set per connection. */
export const rlsPolicyUsing = sql`current_setting('resmart.tenant_id', true) IS NOT NULL AND current_setting('resmart.tenant_id', true)::uuid = tenant_id`;

/** Convenience: the set of reservation states that hold inventory (spec §3.2). */
export const INVENTORY_STATES = ['provisional', 'confirmed'] as const;
