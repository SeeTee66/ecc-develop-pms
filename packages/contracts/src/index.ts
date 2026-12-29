import { z } from 'zod';

/**
 * @resmart/contracts — the single source of truth for API request/response shapes.
 * Every endpoint validates its input against these schemas (spec §12: contracts are the gate).
 * The frontend and any integration consume these types; nothing is hand-rolled per endpoint.
 */

// ---------------------------------------------------------------------------
// Shared primitives
// ---------------------------------------------------------------------------

export const uuid = z.string().uuid();
export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'expected YYYY-MM-DD');
export const isoDateTime = z.string().datetime();

/** ISO-4217 currency code (3 uppercase letters). */
export const currencyCode = z.string().regex(/^[A-Z]{3}$/);

/** Money as integer minor units — never floats across the wire (spec §3.1). */
export const moneyDto = z.object({
  amount: z.number().int(),
  currency: currencyCode,
});

/** A single applied adjustment line; the quote total is the sum of these plus the nightly subtotal. */
export const adjustmentKindSchema = z.enum(['occupancy_supplement', 'discount']);

export const quoteAdjustmentLineDto = z.object({
  adjustmentId: uuid,
  name: z.string(),
  kind: adjustmentKindSchema,
  nights: z.number().int().positive(),
  perNight: moneyDto, // signed impact per eligible night
  percent: z.number().int().min(1).max(100).nullable(),
  amount: moneyDto, // signed total: positive = supplement, negative = discount
  detail: z.string()
});

// ---------------------------------------------------------------------------
// Tenants (spec §3.1)
// ---------------------------------------------------------------------------

export const createTenantRequest = z.object({
  name: z.string().min(1).max(200),
  timezone: z.string().min(1), // IANA, validated against Intl in the domain layer
  currency: currencyCode.optional(), // defaults to EUR
  adminEmail: z.string().email(),
  adminPassword: z.string().min(8).max(100),
  adminName: z.string().min(1).max(200)
});

export const tenantDto = z.object({
  id: uuid,
  slug: z.string(), // public booking URL segment
  name: z.string(),
  timezone: z.string(),
  currency: currencyCode,
  businessDate: isoDate, // property-local commercial calendar (spec §5, DEC-05); advances on close
  createdAt: isoDateTime
});

// ---------------------------------------------------------------------------
// Rooms (spec §3.2) — two independent state axes, both mandatory
// ---------------------------------------------------------------------------

export const cleaningStateSchema = z.enum(['dirty', 'in_cleaning', 'clean', 'inspected']);
export const technicalStateSchema = z.enum(['available', 'out_of_service', 'out_of_inventory']);

export const createRoomRequest = z.object({
  name: z.string().min(1).max(200),
  baseRate: moneyDto, // nightly rate at creation; rates module (T1) refines this
  cleaningState: cleaningStateSchema.default('dirty'),
  technicalState: technicalStateSchema.default('available')
});

export const updateRoomCleaningRequest = z.object({
  to: cleaningStateSchema,
  reason: z.string().min(1).max(500) // mandatory for non-forward moves (spec §3.2)
});

export const updateRoomTechnicalRequest = z.object({
  to: technicalStateSchema,
  reason: z.string().min(1).max(500) // mandatory for non-forward moves (spec §3.2)
});

export const roomDto = z.object({
  id: uuid,
  name: z.string(),
  baseRate: moneyDto,
  cleaningState: cleaningStateSchema,
  technicalState: technicalStateSchema,
  createdAt: isoDateTime,
  updatedAt: isoDateTime
});

// ---------------------------------------------------------------------------
// Reservations (spec §3.2) — the commercial object; 5 states
// ---------------------------------------------------------------------------

export const reservationStateSchema = z.enum([
  'provisional',
  'confirmed',
  'cancelled',
  'no_show',
  'completed'
]);

export const createReservationRequest = z
  .object({
    roomId: uuid,
    checkIn: isoDate,
    checkOut: isoDate, // exclusive night boundary; must be after checkIn
    guestName: z.string().min(1).max(300),
    guestEmail: z.string().email().optional(), // links the stay to the guest registry
    occupancy: z.number().int().min(1).max(10).optional(), // people in the room; drives occupancy supplements (FR-06-04)
    // T1 will add rates/pricing; the slice keeps the commercial minimum.
  })
  .refine((r) => r.checkOut > r.checkIn, { message: 'checkOut must be after checkIn' });

export const updateReservationStateRequest = z.object({
  to: reservationStateSchema,
  // Mandatory for terminal states (no_show, completed) — spec §3.2: "il motivo è obbligatorio".
  reason: z.string().min(1).max(500)
});

export const reservationDto = z.object({
  id: uuid,
  roomId: uuid,
  roomName: z.string(),
  guestName: z.string(),
  guestId: uuid.nullable(),
  portalToken: uuid.nullable(),
  checkIn: isoDate,
  checkOut: isoDate,
  state: reservationStateSchema,
  price: z
    .object({
      total: moneyDto,
      pricedAt: isoDateTime
    })
    .nullable(), // null only for legacy rows created before T1.2
  payment: z
    .object({
      paid: moneyDto,
      due: moneyDto,
      status: z.enum(['unpaid', 'partially_paid', 'paid'])
    })
    .nullable(), // null when the reservation has no price snapshot
  cancellation: z
    .object({
      code: z.string(),
      deadline: isoDate,
      penalty: moneyDto
    })
    .nullable(), // null for legacy rows created before the policy snapshot
  createdAt: isoDateTime,
  updatedAt: isoDateTime
});

// Reservation price detail (T1.2) — the immutable snapshot, night by night.
export const cancellationQuoteDto = z.object({
  reservationId: uuid,
  deadline: isoDate,
  penalty: moneyDto,
  chargeable: z.boolean(), // true when cancelling today costs the penalty
  today: isoDate
});

export const reservationPriceDto = z.object({
  reservationId: uuid,
  roomId: uuid,
  checkIn: isoDate,
  checkOut: isoDate,
  subtotal: moneyDto,
  adjustments: z.array(quoteAdjustmentLineDto),
  total: moneyDto,
  pricedAt: isoDateTime.nullable(),
  nights: z.array(
    z.object({
      date: isoDate,
      amount: moneyDto,
      planId: uuid.nullable()
    })
  )
});

// ---------------------------------------------------------------------------
// Stays (spec §3.2) — the physical object; 3 states, distinct from reservations
// ---------------------------------------------------------------------------

export const stayStateSchema = z.enum(['awaiting', 'in_house', 'finished']);

/** A stay is opened from a confirmed reservation; dates are inherited, never re-entered. */
export const createStayRequest = z.object({
  reservationId: uuid
});

export const updateStayStateRequest = z.object({
  to: stayStateSchema,
  reason: z.string().min(1).max(500) // mandatory for non-forward moves (spec §3.2)
});

export const stayDto = z.object({
  id: uuid,
  reservationId: uuid,
  roomId: uuid,
  state: stayStateSchema,
  checkInAt: isoDateTime.optional(), // set at check-in (property-local instant)
  checkOutAt: isoDateTime.optional() // set at check-out
});

// ---------------------------------------------------------------------------
// Availability (spec §3.2) — range-based, per room
// ---------------------------------------------------------------------------

export const availabilityDto = z.object({
  from: isoDate,
  to: isoDate, // exclusive
  rooms: z.array(
    z.object({
      roomId: uuid,
      name: z.string(),
      sellable: z.boolean(), // technical axis AND no overlapping inventory-holding reservation
      reason: z.enum(['out_of_service', 'booked', 'blocked', 'held', 'restricted']).nullable() // null when sellable; FR-02-01/06-03: restrictions carry a verifiable reason
    })
  )
});

// ---------------------------------------------------------------------------
// Planning (T1.3, FR-03) — rooms × dates grid and inventory blocks
// ---------------------------------------------------------------------------

export const planningCellDto = z.object({
  date: isoDate,
  status: z.enum(['free', 'booked', 'blocked', 'out_of_service']),
  reservationId: uuid.nullable(),
  guestName: z.string().nullable(),
  blockId: uuid.nullable()
});

export const planningRoomDto = z.object({
  roomId: uuid,
  name: z.string(),
  cells: z.array(planningCellDto)
});

export const planningDto = z.object({
  from: isoDate,
  to: isoDate, // exclusive
  days: z.array(isoDate),
  rooms: z.array(planningRoomDto)
});

export const createRoomBlockRequest = z
  .object({
    roomId: uuid,
    from: isoDate,
    to: isoDate, // exclusive
    reason: z.string().min(1).max(500)
  })
  .refine((b) => b.to > b.from, { message: 'to must be after from' });

export const releaseRoomBlockRequest = z.object({
  reason: z.string().min(1).max(500)
});

export const roomBlockDto = z.object({
  id: uuid,
  roomId: uuid,
  from: isoDate,
  to: isoDate,
  reason: z.string(),
  createdAt: isoDateTime,
  releasedAt: isoDateTime.nullable()
});

// ---------------------------------------------------------------------------
// Folio and cashiering (T1.4, FR-05) — one folio per stay, append-only ledger
// ---------------------------------------------------------------------------

export const folioStatusSchema = z.enum(['open', 'closed']);
export const folioMovementTypeSchema = z.enum(['charge', 'payment']);
export const folioMovementSourceSchema = z.enum(['room_night', 'manual', 'upsell']);

export const folioMovementDto = z.object({
  id: uuid,
  type: folioMovementTypeSchema,
  source: folioMovementSourceSchema,
  description: z.string(),
  amount: moneyDto, // always positive; direction comes from `type`
  stayDate: isoDate.nullable(),
  businessDate: isoDate.nullable(),
  createdAt: isoDateTime
});

export const folioDto = z.object({
  id: uuid,
  stayId: uuid,
  reservationId: uuid,
  status: folioStatusSchema,
  currency: z.string().length(3),
  openedAt: isoDateTime,
  closedAt: isoDateTime.nullable(),
  charges: moneyDto,
  payments: moneyDto,
  balance: moneyDto, // charges - payments; zero to close
  movements: z.array(folioMovementDto)
});

export const openFolioRequest = z.object({ stayId: uuid });

export const addFolioMovementRequest = z.object({
  type: folioMovementTypeSchema,
  description: z.string().min(1).max(300),
  amount: moneyDto,
  businessDate: isoDate.optional()
});

export const closeFolioRequest = z.object({ reason: z.string().min(1).max(500) });

// ---------------------------------------------------------------------------
// Operational tasks (T1.5, FR-19)
// ---------------------------------------------------------------------------

export const taskTypeSchema = z.enum(['cleaning', 'inspection', 'maintenance']);
export const taskStateSchema = z.enum(['pending', 'in_progress', 'done']);
export const taskOriginSchema = z.enum(['checkout', 'manual']);

export const taskDto = z.object({
  id: uuid,
  roomId: uuid,
  stayId: uuid.nullable(),
  type: taskTypeSchema,
  state: taskStateSchema,
  origin: taskOriginSchema,
  title: z.string(),
  assignedTo: uuid.nullable(),
  notes: z.string().nullable(),
  dueDate: isoDate.nullable(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
  completedAt: isoDateTime.nullable()
});

export const createTaskRequest = z.object({
  roomId: uuid,
  type: taskTypeSchema,
  title: z.string().min(1).max(200),
  notes: z.string().max(1000).optional(),
  dueDate: isoDate.optional()
});

export const assignTaskRequest = z.object({ userId: uuid });
export const completeTaskRequest = z.object({ notes: z.string().max(1000).optional() });

// ---------------------------------------------------------------------------
// Maintenance tickets (T1.6, FR-18)
// ---------------------------------------------------------------------------

export const maintenancePrioritySchema = z.union([z.literal(1), z.literal(2), z.literal(3)]);
export const maintenanceStateSchema = z.enum(['open', 'in_progress', 'resolved']);

export const maintenanceTicketDto = z.object({
  id: uuid,
  roomId: uuid.nullable(),
  title: z.string(),
  description: z.string(),
  priority: maintenancePrioritySchema, // 1 urgent, 2 normal, 3 low
  state: maintenanceStateSchema,
  reportedBy: uuid.nullable(),
  assignedTo: uuid.nullable(),
  resolution: z.string().nullable(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
  resolvedAt: isoDateTime.nullable()
});

export const createMaintenanceTicketRequest = z.object({
  roomId: uuid.nullable().optional(),
  title: z.string().min(1).max(200),
  description: z.string().min(1).max(2000),
  priority: maintenancePrioritySchema.default(2)
});

export const updateMaintenanceTicketRequest = z.object({
  state: maintenanceStateSchema.optional(),
  resolution: z.string().min(1).max(2000).optional(),
  assignedTo: uuid.nullable().optional()
});

// ---------------------------------------------------------------------------
// Public booking engine (T2.1, FR-09) — anonymous availability, holds, bookings
// ---------------------------------------------------------------------------

export const holdStateSchema = z.enum(['active', 'consumed', 'expired', 'released']);

export const publicHotelDto = z.object({
  slug: z.string(),
  name: z.string(),
  timezone: z.string(),
  currency: currencyCode
});

export const publicAvailabilityDto = z.object({
  from: isoDate,
  to: isoDate,
  rooms: z.array(
    z.object({
      roomId: uuid,
      name: z.string(),
      available: z.boolean(),
      reason: z.enum(['booked', 'blocked', 'held', 'out_of_service', 'restricted']).nullable(),
      total: moneyDto.nullable(), // quoted total for the whole stay, null when unavailable
      nights: z.array(z.object({ date: isoDate, amount: moneyDto }))
    })
  )
});

export const createHoldRequest = z
  .object({
    roomId: uuid,
    checkIn: isoDate,
    checkOut: isoDate,
    guestName: z.string().min(1).max(200),
    guestEmail: z.string().email(),
    occupancy: z.number().int().min(1).max(10).optional(), // people in the room; drives occupancy supplements
  })
  .refine((r) => r.checkOut > r.checkIn, { message: 'checkOut must be after checkIn' });

export const bookingHoldDto = z.object({
  token: z.string(),
  roomId: uuid,
  checkIn: isoDate,
  checkOut: isoDate,
  expiresAt: isoDateTime,
  state: holdStateSchema,
  total: moneyDto
});

export const createPublicBookingRequest = z.object({
  holdToken: z.string().min(8).max(200),
  guestName: z.string().min(1).max(200).optional(),
  guestEmail: z.string().email().optional()
});

export const publicBookingDto = z.object({
  reservationId: uuid,
  portalToken: uuid,
  roomId: uuid,
  guestName: z.string(),
  guestId: uuid.nullable(),
  checkIn: isoDate,
  checkOut: isoDate,
  state: reservationStateSchema,
  total: moneyDto,
  cancellation: z
    .object({ code: z.string(), deadline: isoDate, penalty: moneyDto })
    .nullable(),
  deposit: z
    .object({
      paymentId: uuid,
      amount: moneyDto,
      balance: moneyDto,
      status: z.enum(['pending', 'succeeded', 'failed', 'refunded']),
      clientSecret: z.string().nullable() // sandbox/stripe intent secret
    })
    .nullable()
});

// ---------------------------------------------------------------------------
// Payments (T2.3, DEC-03a/04) — deposit 30% online, balance at the property
// ---------------------------------------------------------------------------

export const paymentStatusSchema = z.enum(['pending', 'succeeded', 'failed', 'refunded']);
export const paymentKindSchema = z.enum(['deposit', 'balance']);

export const paymentDto = z.object({
  id: uuid,
  kind: paymentKindSchema,
  provider: z.enum(['sandbox', 'stripe']),
  amount: moneyDto,
  status: paymentStatusSchema,
  createdAt: isoDateTime,
  paidAt: isoDateTime.nullable()
});

/** What the guest still owes: paid vs due, derived from succeeded payments. */
export const reservationPaymentDto = z.object({
  paid: moneyDto,
  due: moneyDto,
  status: z.enum(['unpaid', 'partially_paid', 'paid'])
});

// ---------------------------------------------------------------------------
// Guest registry (T3.1, FR-11)
// ---------------------------------------------------------------------------

export const guestDto = z.object({
  id: uuid,
  firstName: z.string(),
  lastName: z.string(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  language: z.string(),
  notes: z.string().nullable(),
  marketingConsent: z.boolean(),
  consentSource: z.string().nullable(),
  consentAt: isoDateTime.nullable(),
  anonymisedAt: isoDateTime.nullable(),
  createdAt: isoDateTime
});

export const createGuestRequest = z.object({
  firstName: z.string().min(1).max(120),
  lastName: z.string().min(1).max(120),
  email: z.string().email().optional(),
  phone: z.string().max(40).optional(),
  language: z.string().length(2).optional(),
  notes: z.string().max(2000).optional()
});

export const updateGuestRequest = z.object({
  firstName: z.string().min(1).max(120).optional(),
  lastName: z.string().min(1).max(120).optional(),
  phone: z.string().max(40).nullable().optional(),
  language: z.string().length(2).optional(),
  notes: z.string().max(2000).nullable().optional()
});

export const setGuestConsentRequest = z.object({
  granted: z.boolean(),
  source: z.enum(['reception', 'booking_engine', 'import'])
});

// ---------------------------------------------------------------------------
// Analytics (T2.6) — occupancy, ADR, RevPAR
// ---------------------------------------------------------------------------

export const analyticsDayDto = z.object({
  date: isoDate,
  soldNights: z.number().int(),
  revenue: moneyDto
});

export const analyticsDto = z.object({
  from: isoDate,
  to: isoDate,
  days: z.number().int(),
  rooms: z.number().int(),
  availableNights: z.number().int(),
  soldNights: z.number().int(),
  revenue: moneyDto,
  occupancy: z.number().min(0).max(1), // fraction, formatted by the caller
  adr: moneyDto,
  revpar: moneyDto,
  byDay: z.array(analyticsDayDto)
});

// ---------------------------------------------------------------------------
// Organizations over properties (T4.3, DEC-19/20/21/22)
// ---------------------------------------------------------------------------

export const organizationDto = z.object({
  id: uuid,
  name: z.string(),
  role: z.enum(['org_admin', 'org_viewer'])
});

export const createOrganizationRequest = z.object({ name: z.string().min(2).max(120) });

export const propertyGrantDto = z.object({
  tenantId: uuid,
  slug: z.string(),
  name: z.string(),
  grantedAt: isoDateTime
});

export const organizationPropertyKpiDto = z.object({
  tenantId: uuid,
  slug: z.string(),
  name: z.string(),
  rooms: z.number().int().nonnegative(),
  occupied: z.number().int().nonnegative(),
  arrivalsToday: z.number().int().nonnegative(),
  departuresToday: z.number().int().nonnegative(),
  revenue30d: moneyDto
});

export const grantPropertyRequest = z.object({ slug: z.string().min(1).max(80), consentCode: z.string().min(8).max(64) });

export const consentCodeDto = z.object({ code: z.string(), expiresAt: isoDateTime });

// ---------------------------------------------------------------------------
// Upselling (T3.6, FR-15)
// ---------------------------------------------------------------------------

export const upsellOfferDto = z.object({
  id: uuid,
  name: z.string(),
  description: z.string().nullable(),
  price: moneyDto,
  active: z.boolean()
});

export const createUpsellOfferRequest = z.object({
  name: z.string().min(2).max(120),
  description: z.string().max(500).optional(),
  price: moneyDto
});

export const sellUpsellRequest = z.object({ stayId: uuid, offerId: uuid });

export const upsellSaleDto = z.object({
  id: uuid,
  stayId: uuid,
  offerId: uuid,
  movementId: uuid,
  price: moneyDto,
  soldAt: isoDateTime
});

// ---------------------------------------------------------------------------
// Read-only AI suggestions (T3.5, DEC-07b/DEC-08)
// ---------------------------------------------------------------------------

export const aiSuggestionDto = z.object({
  id: uuid,
  reservationId: uuid.nullable(),
  kind: z.enum(['summary', 'reply_draft']),
  provider: z.enum(['sandbox', 'openai']),
  status: z.enum(['generated', 'fallback', 'failed']),
  content: z.string(),
  createdAt: isoDateTime
});

export const aiDraftRequest = z.object({
  intent: z.enum(['arrival', 'late_checkin', 'cancellation', 'request', 'general'])
});

// ---------------------------------------------------------------------------
// Guest messaging (T3.4, FR-12/14)
// ---------------------------------------------------------------------------

export const sendGuestMessageRequest = z.object({
  subject: z.string().min(3).max(120).optional(),
  body: z.string().min(1).max(2000)
});

export const guestMessageDto = z.object({
  id: uuid,
  reservationId: uuid.nullable(),
  subject: z.string(),
  status: z.enum(['recorded', 'sent', 'failed']),
  createdAt: isoDateTime
});

// ---------------------------------------------------------------------------
// Guest portal (T3.3, FR-13) — tokenised, anonymous access per reservation
// ---------------------------------------------------------------------------

export const guestRequestKind = z.enum(['late_checkin', 'extra_bed', 'crib', 'transfer', 'other']);

export const guestRequestDto = z.object({
  id: uuid,
  kind: guestRequestKind,
  note: z.string().nullable(),
  status: z.enum(['open', 'done', 'declined']),
  createdAt: isoDateTime
});

export const stayPortalOfferDto = z.object({
  id: uuid,
  name: z.string(),
  description: z.string().nullable(),
  price: moneyDto, // incremental price charged on the room account
  sold: z.boolean() // already ordered on this stay (one sale per offer)
});

export const stayPortalPurchaseDto = z.object({
  offerId: uuid,
  name: z.string(),
  price: moneyDto,
  soldAt: isoDateTime
});

export const stayPortalDto = z.object({
  hotelName: z.string(),
  guestName: z.string(), // first name only: the token is the only credential
  roomName: z.string(),
  checkIn: isoDate,
  checkOut: isoDate,
  state: reservationStateSchema,
  arrivalTime: z.string().nullable(),
  notes: z.string().nullable(),
  // FR-15-03: offers are shown to the guest; only an in-house stay can order.
  inHouse: z.boolean(),
  offers: z.array(stayPortalOfferDto),
  purchases: z.array(stayPortalPurchaseDto),
  requests: z.array(guestRequestDto),
  messages: z.array(
    z.object({ subject: z.string(), body: z.string().nullable(), createdAt: isoDateTime })
  )
});

export const portalPreferencesRequest = z.object({
  arrivalTime: z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/, 'arrivalTime must be HH:MM'),
  notes: z.string().max(500).optional()
});

export const createPortalRequest = z.object({
  kind: guestRequestKind,
  note: z.string().max(500).optional()
});

export const resolveGuestRequestRequest = z.object({
  status: z.enum(['done', 'declined'])
});

export const portalUpsellPurchaseRequest = z.object({ offerId: uuid });

// ---------------------------------------------------------------------------
// Pace / forecast (T3.2) — on-the-books vs recent pickup
// ---------------------------------------------------------------------------

export const analyticsPaceDto = z.object({
  from: isoDate,
  to: isoDate,
  windowDays: z.number().int(),
  onBooks: z.object({
    soldNights: z.number().int(),
    availableNights: z.number().int(),
    occupancy: z.number().min(0).max(1),
    revenue: moneyDto,
    adr: moneyDto,
    revpar: moneyDto
  }),
  pickup: z.object({
    reservations: z.number().int(),
    roomNights: z.number().int(),
    revenue: moneyDto,
    since: isoDateTime
  }),
  byDay: z.array(analyticsDayDto)
});

// ---------------------------------------------------------------------------
// Channel manager outbound ARI (T2.2, DEC-03b)
// ---------------------------------------------------------------------------

export const channelPushRequest = z
  .object({ from: isoDate, to: isoDate }) // exclusive `to`
  .refine((r) => r.to > r.from, { message: 'to must be after from' });

export const channelPushDto = z.object({
  id: uuid,
  roomId: uuid,
  provider: z.enum(['siteminder_sandbox', 'siteminder']),
  date: isoDate,
  available: z.boolean(),
  rate: moneyDto.nullable(),
  status: z.enum(['accepted', 'rejected']),
  error: z.string().nullable(),
  pushedAt: isoDateTime
});

export const googleFeedDto = z.object({
  id: uuid,
  propertyId: z.string(),
  label: z.string(),
  lastFetchedAt: isoDateTime.nullable(),
  createdAt: isoDateTime
});

export const createGoogleFeedRequest = z.object({
  /** Hotel ID from Hotel Center; must match the Hotel List Feed listing id. */
  propertyId: z.string().trim().regex(/^[A-Za-z0-9._-]{1,64}$/),
  label: z.string().trim().min(1).max(80)
});

export const createGoogleFeedResponse = z.object({
  id: uuid,
  pricesPath: z.string(),
  metadataPath: z.string()
});

export const googlePricesQuery = z.object({
  checkin: isoDate,
  nights: z.coerce.number().int().min(1).max(30)
});

export const channelSourceSchema = z.enum(['booking', 'expedia', 'airbnb', 'other']);
export type ChannelSource = z.infer<typeof channelSourceSchema>;

/**
 * Inbound reservation from a partner (T2.2c). The partner's own reference is the
 * natural key: the same reference replayed is the same booking, never a second one.
 */
export const channelReservationRequest = z
  .object({
    source: channelSourceSchema,
    externalRef: z.string().trim().min(1).max(120),
    roomId: uuid,
    checkIn: isoDate,
    checkOut: isoDate,
    guestName: z.string().min(1).max(300),
    guestEmail: z.string().email().optional(),
    occupancy: z.number().int().min(1).max(10).optional()
  })
  .refine((r) => r.checkOut > r.checkIn, { message: 'checkOut must be after checkIn' });

export const channelReservationResponse = z.object({
  created: z.boolean(),
  reservation: z.object({
    id: uuid,
    state: z.string(),
    roomId: uuid,
    checkIn: isoDate,
    checkOut: isoDate,
    guestName: z.string(),
    total: moneyDto.nullable(),
    source: z.string(),
    externalRef: z.string().nullable()
  })
});

export const channelCancelRequest = z.object({
  source: channelSourceSchema,
  externalRef: z.string().trim().min(1).max(120),
  reason: z.string().trim().min(1).max(500)
});

export const icalFeedDto = z.object({
  id: uuid,
  roomId: uuid.nullable(),
  roomName: z.string().nullable(),
  kind: z.enum(['import', 'export']),
  label: z.string(),
  url: z.string().nullable(),
  lastSyncedAt: isoDateTime.nullable(),
  lastStatus: z.enum(['ok', 'error']).nullable(),
  lastError: z.string().nullable(),
  createdAt: isoDateTime
});

export const createIcalExportRequest = z.object({
  roomId: uuid,
  label: z.string().trim().min(1).max(80)
});

export const createIcalExportResponse = z.object({
  id: uuid,
  /** Shown once: it is the secret in the URL an OTA subscribes to. */
  path: z.string(),
  url: z.string(),
  roomName: z.string()
});

export const createIcalImportRequest = z.object({
  roomId: uuid,
  url: z.string().url().max(2000),
  label: z.string().trim().min(1).max(80)
});

export const icalSyncResultDto = z.object({
  feedId: uuid,
  status: z.enum(['ok', 'error']),
  created: z.number().int(),
  updated: z.number().int(),
  removed: z.number().int(),
  skipped: z.number().int(),
  error: z.string().nullable()
});

export const channelPushResultDto = z.object({
  from: isoDate,
  to: isoDate,
  pushed: z.number().int(),
  accepted: z.number().int(),
  rejected: z.number().int(),
  provider: z.enum(['siteminder_sandbox', 'siteminder'])
});

// ---------------------------------------------------------------------------
// Audit (spec §3.2) — append-only, mandatory for state changes and financial ops
// ---------------------------------------------------------------------------

export const auditEntryDto = z.object({
  id: z.number().int(),
  entityType: z.string(),
  entityId: uuid,
  action: z.string(),
  reason: z.string().nullable(),
  actorId: uuid.nullable(), // null = system (bootstrap, scheduled jobs)
  at: isoDateTime
});

// ---------------------------------------------------------------------------
// Auth (spec §2.2) — roles are a configurable model, checked server-side per operation
// ---------------------------------------------------------------------------

export const userRoleSchema = z.enum([
  'admin',
  'duty_manager',
  'reception',
  'housekeeping',
  'accounting'
]);

export const loginRequest = z.object({
  email: z.string().email(),
  password: z.string().min(1)
});

export const loginResponse = z.object({
  /** Empty when `mfaRequired` is true: the caller must complete the second factor. */
  token: z.string(),
  tenantId: uuid,
  userId: uuid,
  role: userRoleSchema,
  mfaRequired: z.boolean().optional(),
  /** Short-lived half-token (5 min) accepted only by POST /auth/mfa/verify. */
  challenge: z.string().optional()
});

// ---------------------------------------------------------------------------
// Staff users (FR-25-02) — property accounts created by the administrator
// ---------------------------------------------------------------------------
/**
 * Account lifecycle (FR-25-02). `disabled` blocks login and invalidates every
 * token issued before the change; re-enabling does not resurrect old tokens.
 */
export const userStatusSchema = z.enum(['active', 'disabled']);

export const updateUserStatusRequest = z.object({
  status: userStatusSchema,
  // Same reason discipline as the other audited state changes (BR-02).
  reason: z.string().min(3).max(200)
});

/**
 * Staff users (FR-25-02, partial): an administrator creates the accounts of the
 * property; the role is a configurable model (spec §2.2), checked server-side.
 * The password is hashed on write and never returned. Invitations and MFA are
 * still open (see docs/project-status.md). Deactivation and session revocation
 * are delivered; `status` is part of the contract.
 */
export const userDto = z.object({
  id: uuid,
  email: z.string().email(),
  name: z.string(),
  role: userRoleSchema,
  status: userStatusSchema,
  createdAt: isoDateTime
});

export const createUserRequest = z.object({
  email: z.string().email(),
  name: z.string().min(1).max(200),
  role: userRoleSchema,
  // Same floor as the tenant bootstrap admin password.
  password: z.string().min(8).max(100)
});

// ---------------------------------------------------------------------------
// Staff invitations (FR-25-02) — the administrator invites, the person accepts
// ---------------------------------------------------------------------------

/**
 * Invite lifecycle. `expired` is derived at read time from `expiresAt`; the
 * stored states are pending/accepted/revoked. A used or revoked token can never
 * create a second account.
 */
export const inviteStatusSchema = z.enum(['pending', 'accepted', 'revoked', 'expired']);

export const userInviteDto = z.object({
  id: uuid,
  email: z.string().email(),
  name: z.string(),
  role: userRoleSchema,
  status: inviteStatusSchema,
  expiresAt: isoDateTime,
  createdAt: isoDateTime
});

export const createUserInviteRequest = z.object({
  email: z.string().email(),
  name: z.string().min(1).max(200),
  role: userRoleSchema
});

/** The invitee chooses the password; the role and identity come from the invite. */
export const acceptUserInviteRequest = z.object({
  password: z.string().min(8).max(100)
});

/**
 * Creation response. `acceptPath` is the web path of the invitation (the token
 * is not echoed back separately): the administrator can hand the link over
 * directly when the sandbox email provider is in use.
 */
export const userInviteCreatedDto = userInviteDto.extend({
  acceptPath: z.string()
});

// ---------------------------------------------------------------------------
// Staff sessions (FR-25-02, NFR-02) — an administrator can revoke the sessions
// of a colleague without disabling the account
// ---------------------------------------------------------------------------

/**
 * Session lifecycle, derived at read time: `revoked` when it was closed on
 * purpose (logout, admin revocation, deactivation), `expired` when its TTL
 * passed, `active` otherwise. The stored row is the authority for the guard.
 */
export const userSessionStatusSchema = z.enum(['active', 'revoked', 'expired']);

export const userSessionDto = z.object({
  id: uuid,
  issuedAt: isoDateTime,
  expiresAt: isoDateTime,
  revokedAt: isoDateTime.nullable(),
  status: userSessionStatusSchema
});

/**
 * Revoke one session of the account, or every live one when `sessionId` is
 * omitted. The reason is mandatory and audited (BR-02); the account itself is
 * untouched, so the colleague signs in again and keeps working.
 */
export const revokeUserSessionsRequest = z.object({
  reason: z.string().min(3).max(200),
  sessionId: uuid.optional()
});

export const userSessionsRevokedDto = z.object({
  revoked: z.number().int().nonnegative(),
  sessionIds: z.array(uuid)
});
// ---------------------------------------------------------------------------
// Business-date close (spec §3.3, FR-04-06, E2E-08) — resumable, checkpointed
// ---------------------------------------------------------------------------

export const closeStateSchema = z.enum(['running', 'closed']);
export const closeStepSchema = z.enum(['prerequisites', 'room_nights', 'reconciliation', 'advance']);

export const closeBusinessDateRequest = z.object({
  // Omitted → close the tenant's current business date.
  businessDate: isoDate.optional()
});

export const closeRunDto = z.object({
  businessDate: isoDate,
  state: closeStateSchema,
  step: closeStepSchema, // next step to execute (checkpoint)
  postedNights: z.number().int(),
  error: z.string().nullable(),
  startedAt: isoDateTime,
  closedAt: isoDateTime.nullable()
});

// ---------------------------------------------------------------------------
// Session (spec §2.2) — who am I, where am I
// ---------------------------------------------------------------------------

export const meDto = z.object({
  user: z.object({
    id: uuid,
    name: z.string(),
    role: userRoleSchema
  }),
  tenant: tenantDto,
  /**
   * Permission keys this role holds, resolved on the server from the single
   * PERMISSIONS map (spec §2.2, UX-01). The shell uses them to hide what the
   * role cannot use; every route still re-checks them server-side.
   */
  permissions: z.array(z.string())
});

// ---------------------------------------------------------------------------
// Events (spec §3.3) — outbox envelope; payloads stay minimal, no PII
// ---------------------------------------------------------------------------

export const eventDto = z.object({
  id: z.number().int(),
  tenantId: uuid,
  eventType: z.string(), // e.g. 'reservation.confirmed'
  aggregateId: uuid,
  version: z.number().int(), // per-aggregate monotonic; duplicates must not corrupt state
  payload: z.record(z.unknown()),
  correlationId: uuid.nullable(),
  occurredAt: isoDateTime,
  publishedAt: isoDateTime.nullable()
});

// ---------------------------------------------------------------------------
// Rates (spec §4.06, FR-06-01/02/05) — deterministic nightly pricing
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Stay restrictions (FR-06-03, FR-06-05) — stop-sell, min/max stay, CTA/CTD,
// advance booking, channel scope. One row per stay date + room scope
// (null = property) + channel; the most specific applicable row wins whole.
// ---------------------------------------------------------------------------
export const restrictionChannelSchema = z.enum(['all', 'direct', 'booking_engine']);

export const restrictionCodeSchema = z.enum([
  'STOP_SELL',
  'CLOSED_TO_ARRIVAL',
  'CLOSED_TO_DEPARTURE',
  'MIN_STAY',
  'MAX_STAY',
  'MIN_ADVANCE',
  'MAX_ADVANCE'
]);

export const restrictionViolationDto = z.object({
  code: restrictionCodeSchema,
  date: isoDate,
  message: z.string()
});

export const dateRestrictionDto = z.object({
  id: uuid,
  stayDate: isoDate,
  roomId: uuid.nullable(), // null = whole property
  channel: restrictionChannelSchema,
  stopSell: z.boolean(),
  minStay: z.number().int().nullable(),
  maxStay: z.number().int().nullable(),
  closedToArrival: z.boolean(),
  closedToDeparture: z.boolean(),
  minAdvanceDays: z.number().int().nullable(),
  maxAdvanceDays: z.number().int().nullable(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime
});

export const upsertDateRestrictionRequest = z.object({
  stayDate: isoDate,
  roomId: uuid.nullable().optional(),
  channel: restrictionChannelSchema.optional(),
  stopSell: z.boolean().optional(),
  minStay: z.number().int().nullable().optional(),
  maxStay: z.number().int().nullable().optional(),
  closedToArrival: z.boolean().optional(),
  closedToDeparture: z.boolean().optional(),
  minAdvanceDays: z.number().int().nullable().optional(),
  maxAdvanceDays: z.number().int().nullable().optional()
});

export const dateRestrictionCheckDto = z.object({
  roomId: uuid,
  checkIn: isoDate,
  checkOut: isoDate,
  channel: restrictionChannelSchema,
  sellable: z.boolean(),
  violations: z.array(restrictionViolationDto)
});
export const derivationKindSchema = z.enum(['fixed', 'percent']);
export const roundingModeSchema = z.enum(['none', 'up', 'down', 'nearest']);
export const rateDerivationDto = z.object({
  basePlanId: uuid,
  kind: derivationKindSchema,
  value: z.number().int(),
  rounding: roundingModeSchema
});
export type DerivationKind = z.infer<typeof derivationKindSchema>;
export type RoundingMode = z.infer<typeof roundingModeSchema>;
export type RateDerivationDto = z.infer<typeof rateDerivationDto>;

// ---------------------------------------------------------------------------
export const ratePlanDto = z.object({
  id: uuid,
  roomId: uuid.nullable(), // null = whole property
  name: z.string(),
  amount: moneyDto.nullable(), // null when the plan is derived
  validFrom: isoDate,
  validTo: isoDate,
  daysOfWeek: z.array(z.number().int().min(0).max(6)).nullable(),
  priority: z.number().int(),
  minRate: moneyDto.nullable(),
  maxRate: moneyDto.nullable(),
  derivation: rateDerivationDto.nullable(),
  rounding: roundingModeSchema,
  createdAt: isoDateTime,
  updatedAt: isoDateTime
});



export const createRatePlanRequest = z
  .object({
    name: z.string().min(1).max(200),
    roomId: uuid.nullable().optional(),
    amount: moneyDto.optional(),
    derivation: z
      .object({
        basePlanId: uuid,
        kind: derivationKindSchema,
        value: z.number().int(),
        rounding: roundingModeSchema.default('none')
      })
      .optional(),
    validFrom: isoDate,
    validTo: isoDate,
    daysOfWeek: z.array(z.number().int().min(0).max(6)).max(7).nullable().optional(),
    priority: z.number().int().min(0).max(1000).default(0),
    minRate: moneyDto.nullable().optional(),
    maxRate: moneyDto.nullable().optional()
  })
  .refine((r) => r.validTo >= r.validFrom, { message: 'validTo must not precede validFrom' })
  .refine((r) => !r.minRate || !r.maxRate || r.maxRate.amount >= r.minRate.amount, {
    message: 'maxRate must not be below minRate'
  })
  .refine((r) => (r.amount === undefined) !== (r.derivation === undefined), {
    message: 'exactly one of amount or derivation is required'
  });


// ---------------------------------------------------------------------------
// Price adjustments (FR-06-04) — non-fiscal supplements, discounts and promos.
// Every quote exposes the detail line by line: the total must equal the sum
// of the nightly subtotal and these lines (spec FR-06-04 acceptance).
// ---------------------------------------------------------------------------

export const rateAdjustmentDto = z.object({
  id: uuid,
  name: z.string(),
  kind: adjustmentKindSchema,
  roomId: uuid.nullable(),
  validFrom: isoDate,
  validTo: isoDate,
  daysOfWeek: z.array(z.number().int().min(0).max(6)).nullable(),
  minNights: z.number().int().nullable(),
  percent: z.number().int().min(1).max(100).nullable(),
  amount: moneyDto.nullable(), // discount: fixed amount per night
  includedOccupancy: z.number().int().min(0).max(10).nullable(),
  extraPerson: moneyDto.nullable(), // occupancy supplement: price per extra person/night
  maxOccupancy: z.number().int().min(1).max(10).nullable(),
  priority: z.number().int(),
  createdAt: isoDateTime
});

/**
 * Rules are explicit about their conditions: a discount takes exactly one of
 * percent or fixed amount; an occupancy supplement declares the included
 * people and the price per extra person.
 */
export const createRateAdjustmentRequest = z
  .object({
    kind: adjustmentKindSchema,
    name: z.string().min(1).max(200),
    roomId: uuid.nullable().optional(),
    validFrom: isoDate,
    validTo: isoDate,
    daysOfWeek: z.array(z.number().int().min(0).max(6)).max(7).nullable().optional(),
    minNights: z.number().int().min(1).max(60).nullable().optional(),
    priority: z.number().int().min(0).max(1000).default(0),
    percent: z.number().int().min(1).max(100).nullable().optional(),
    amount: moneyDto.nullable().optional(),
    includedOccupancy: z.number().int().min(0).max(10).nullable().optional(),
    extraPerson: moneyDto.nullable().optional(),
    maxOccupancy: z.number().int().min(1).max(10).nullable().optional()
  })
  .superRefine((r, ctx) => {
    if (r.validTo < r.validFrom) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'validTo must not precede validFrom', path: ['validTo'] });
    }
    if (r.kind === 'occupancy_supplement') {
      if (r.includedOccupancy === null || r.includedOccupancy === undefined) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'includedOccupancy is required for an occupancy supplement', path: ['includedOccupancy'] });
      }
      if (!r.extraPerson || r.extraPerson.amount <= 0) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'extraPerson must be a positive amount', path: ['extraPerson'] });
      }
      if (r.percent !== null && r.percent !== undefined) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'an occupancy supplement cannot carry a percent discount', path: ['percent'] });
      }
      if (r.amount !== null && r.amount !== undefined) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'an occupancy supplement cannot carry a fixed discount', path: ['amount'] });
      }
    } else {
      const hasPercent = r.percent !== null && r.percent !== undefined;
      const hasAmount = r.amount !== null && r.amount !== undefined && r.amount.amount > 0;
      if (hasPercent === hasAmount) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'a discount takes exactly one of percent or amount', path: ['percent'] });
      }
      if (r.includedOccupancy !== null && r.includedOccupancy !== undefined) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'includedOccupancy applies to occupancy supplements only', path: ['includedOccupancy'] });
      }
    }
  });

export type AdjustmentKind = z.infer<typeof adjustmentKindSchema>;
export const rateQuoteNightDto = z.object({
  date: isoDate,
  amount: moneyDto,
  planId: uuid.nullable(), // null = no plan applied (calendar override or base rate)
  source: z.enum(['base', 'plan', 'calendar']), // which layer produced the amount
  calendarScope: z.enum(['room', 'property']).nullable() // scope of the calendar override
});

export const rateQuoteDto = z.object({
  roomId: uuid,
  checkIn: isoDate,
  checkOut: isoDate,
  nights: z.array(rateQuoteNightDto),
  restrictions: z.object({
    sellable: z.boolean(),
    violations: z.array(restrictionViolationDto)
  }),
  subtotal: moneyDto, // sum of the nightly amounts before adjustments
  adjustments: z.array(quoteAdjustmentLineDto),
  total: moneyDto // always subtotal + sum(adjustments)
});

// ---------------------------------------------------------------------------
// Calendar batch editing (FR-06-06) — change prices and restrictions over a
// date range with a preview, a before/after comparison and per-night outcomes.
// ---------------------------------------------------------------------------

/** Explicit per-night price row (the calendar layer above plans). */
export const dateRateDto = z.object({
  id: uuid,
  roomId: uuid.nullable(), // null = whole property
  stayDate: isoDate,
  amount: moneyDto
});

export const calendarBatchActionSchema = z.enum(['create', 'update', 'remove', 'unchanged', 'skipped']);

export const calendarPriceChangeRequest = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('set'), amount: moneyDto }),
  z.object({ kind: z.literal('percent'), deltaPct: z.number().int().min(-95).max(500) }),
  z.object({ kind: z.literal('remove') })
]);

const restrictionPatchShape = {
  channel: restrictionChannelSchema.default('all'),
  stopSell: z.boolean().optional(),
  minStay: z.number().int().min(1).max(365).nullable().optional(),
  maxStay: z.number().int().min(1).max(365).nullable().optional(),
  closedToArrival: z.boolean().optional(),
  closedToDeparture: z.boolean().optional(),
  minAdvanceDays: z.number().int().min(0).max(730).nullable().optional(),
  maxAdvanceDays: z.number().int().min(0).max(730).nullable().optional()
};

export const calendarRestrictionChangeRequest = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('set'), ...restrictionPatchShape }),
  z.object({ kind: z.literal('remove'), channel: restrictionChannelSchema.default('all') })
]);

export const calendarBatchRequest = z
  .object({
    roomId: uuid.nullable().optional(), // null/absent = whole property
    dateFrom: isoDate,
    dateTo: isoDate,
    daysOfWeek: z.array(z.number().int().min(0).max(6)).max(7).nullable().optional(),
    price: calendarPriceChangeRequest.optional(),
    restrictions: calendarRestrictionChangeRequest.optional()
  })
  .refine((r) => r.dateTo >= r.dateFrom, { message: 'dateTo must not precede dateFrom' })
  .refine((r) => Boolean(r.price ?? r.restrictions), { message: 'at least one of price or restrictions is required' });

export const calendarApplyRequest = calendarBatchRequest.and(
  z.object({
    previewToken: z.string().min(16).max(200),
    reason: z.string().trim().min(1).max(500) // every bulk write states why (spec §3.2)
  })
);

export const calendarPriceNightDto = z.object({
  date: isoDate,
  /** Effective price before the batch (what a guest would be quoted). */
  currentAmount: moneyDto.nullable(),
  /** True when the property scope has different effective prices across rooms. */
  mixedPrices: z.boolean(),
  /** Value of the calendar layer at the batch scope before and after. */
  overrideBefore: moneyDto.nullable(),
  overrideAfter: moneyDto.nullable(),
  action: calendarBatchActionSchema,
  delta: moneyDto.nullable(),
  reason: z.string().nullable()
});

export const restrictionSnapshotDto = z.object({
  stopSell: z.boolean(),
  minStay: z.number().int().nullable(),
  maxStay: z.number().int().nullable(),
  closedToArrival: z.boolean(),
  closedToDeparture: z.boolean(),
  minAdvanceDays: z.number().int().nullable(),
  maxAdvanceDays: z.number().int().nullable()
});

export const calendarRestrictionOutcomeDto = z.object({
  date: isoDate,
  channel: restrictionChannelSchema,
  action: calendarBatchActionSchema,
  before: restrictionSnapshotDto.nullable(),
  after: restrictionSnapshotDto.nullable(),
  reason: z.string().nullable()
});

export const calendarBatchSummaryDto = z.object({
  create: z.number().int(),
  update: z.number().int(),
  remove: z.number().int(),
  unchanged: z.number().int(),
  skipped: z.number().int()
});

export const calendarPreviewDto = z.object({
  scope: z.object({
    roomId: uuid.nullable(),
    label: z.string(),
    roomsAffected: z.number().int() // 1 for a room scope, N for the property
  }),
  span: z.object({ from: isoDate, to: isoDate, days: z.number().int() }),
  currency: currencyCode,
  price: z
    .object({
      operation: z.enum(['set', 'percent', 'remove']),
      nights: z.array(calendarPriceNightDto),
      summary: calendarBatchSummaryDto,
      totalDelta: moneyDto // sum of the per-night deltas (may be negative)
    })
    .nullable(),
  restrictions: z
    .object({
      operation: z.enum(['set', 'remove']),
      rows: z.array(calendarRestrictionOutcomeDto),
      summary: calendarBatchSummaryDto
    })
    .nullable(),
  /**
   * A batch writes PMS data only. External distribution channels are not
   * synchronised by this call (that is an ARI push, T2.2), so the response
   * never claims they were updated.
   */
  channels: z.object({
    applied: z.array(z.string()), // channels whose internal rules changed
    externalSynced: z.boolean(),
    note: z.string()
  }),
  previewToken: z.string(),
  generatedAt: isoDateTime
});

export const calendarApplyResultDto = z.object({
  preview: calendarPreviewDto,
  appliedAt: isoDateTime,
  auditEntityIds: z.array(uuid),
  priceRowsWritten: z.number().int(),
  restrictionRowsWritten: z.number().int()
});

// Group blocks / allotment (T3.7, FR-10-03/04) — contract, pickup, rooming list
// ---------------------------------------------------------------------------
export const groupBlockStatusSchema = z.enum(["open", "released"]);

export const groupBlockRoomDto = z.object({
  roomId: uuid,
  roomName: z.string(),
  from: isoDate,
  to: isoDate
});

export const groupBlockDto = z.object({
  id: uuid,
  name: z.string(),
  companyName: z.string().nullable(),
  contactName: z.string().nullable(),
  checkIn: isoDate,
  checkOut: isoDate,
  cutoffDate: isoDate,
  rate: moneyDto.nullable(), // contracted nightly rate; null = current rates applied at pickup
  currency: currencyCode,
  status: groupBlockStatusSchema,
  notes: z.string().nullable(),
  roomNights: z.number().int(), // nights still held by the block
  pickup: z.object({ reservations: z.number().int(), roomNights: z.number().int() }),
  rooms: z.array(groupBlockRoomDto), // remaining, still-held segments
  createdAt: isoDateTime,
  releasedAt: isoDateTime.nullable(),
  releaseReason: z.string().nullable()
});

export const createGroupBlockRequest = z
  .object({
    name: z.string().min(2).max(200),
    companyName: z.string().max(200).optional(),
    contactName: z.string().max(200).optional(),
    checkIn: isoDate,
    checkOut: isoDate,
    cutoffDate: isoDate.optional(), // defaults to checkIn
    roomIds: z.array(uuid).min(1).max(100),
    rate: moneyDto.nullable().optional(),
    currency: currencyCode,
    notes: z.string().max(1000).optional()
  })
  .refine((b) => b.checkOut > b.checkIn, { message: "checkOut must be after checkIn" })
  .refine((b) => !b.cutoffDate || b.cutoffDate <= b.checkOut, {
    message: "cutoffDate must fall inside the stay window"
  })
  .refine((b) => new Set(b.roomIds).size === b.roomIds.length, { message: "roomIds must be unique" });

export const groupPickupRequest = z
  .object({
    roomId: uuid,
    checkIn: isoDate,
    checkOut: isoDate,
    guestName: z.string().min(1).max(300),
    guestEmail: z.string().email().optional()
  })
  .refine((r) => r.checkOut > r.checkIn, { message: "checkOut must be after checkIn" });

export const groupRoomingListRequest = z.object({
  rows: z
    .array(z.object({ roomId: uuid, guestName: z.string().min(1).max(300), guestEmail: z.string().email().optional() }))
    .min(1)
    .max(100)
});

export const groupPickupResultDto = z.object({
  block: groupBlockDto,
  reservations: z.array(
    z.object({ id: uuid, roomId: uuid, guestName: z.string(), checkIn: isoDate, checkOut: isoDate })
  )
});

export const releaseGroupBlockRequest = z.object({ reason: z.string().min(1).max(500) });

// ---------------------------------------------------------------------------
// Assisted RMS (T3.8, FR-07-01/03/04) — recommendations only, never applied
// ---------------------------------------------------------------------------
export const generateRevenueSuggestionsRequest = z
  .object({ from: isoDate, to: isoDate })
  .refine((r) => r.to > r.from, { message: "to must be after from" });

export const revenueSuggestionDto = z.object({
  id: uuid,
  roomId: uuid,
  roomName: z.string(),
  date: isoDate,
  currentRate: moneyDto,
  suggestedRate: moneyDto,
  deltaPct: z.number().int(), // signed: +10 = proposed 10% above the current rate
  floor: moneyDto,
  ceiling: moneyDto,
  occupancy: z.number().min(0).max(1),
  pickupNights: z.number().int(),
  rationale: z.string(), // why, in plain language, with the inputs used
  status: z.enum(["open", "dismissed"]),
  createdAt: isoDateTime
});

/** FR-07-04: minimum-stay advice for one room/night. Advice only, never applied. */
export const restrictionSuggestionDto = z.object({
  id: uuid,
  roomId: uuid,
  roomName: z.string(),
  date: isoDate,
  currentMinStay: z.number().int().nullable(),
  suggestedMinStay: z.number().int(),
  occupancy: z.number().min(0).max(1),
  pickupNights: z.number().int(),
  rationale: z.string(),
  status: z.enum(["open", "dismissed"]),
  createdAt: isoDateTime
});

// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Inferred types (imported by the API and, later, the frontend)
// ---------------------------------------------------------------------------
// Request types use `z.input` (fields with .default()/.optional() are optional on the wire);
// DTO types use `z.infer` (the fully-populated output shape).
export type CreateTenantRequest = z.input<typeof createTenantRequest>;
export type TenantDto = z.infer<typeof tenantDto>;
export type CreateRoomRequest = z.input<typeof createRoomRequest>;
export type UpdateRoomCleaningRequest = z.input<typeof updateRoomCleaningRequest>;
export type UpdateRoomTechnicalRequest = z.input<typeof updateRoomTechnicalRequest>;
export type RoomDto = z.infer<typeof roomDto>;
export type CleaningState = z.infer<typeof cleaningStateSchema>;
export type TechnicalState = z.infer<typeof technicalStateSchema>;
export type CreateReservationRequest = z.input<typeof createReservationRequest>;
export type UpdateReservationStateRequest = z.input<typeof updateReservationStateRequest>;
export type ReservationDto = z.infer<typeof reservationDto>;
export type ReservationPriceDto = z.infer<typeof reservationPriceDto>;
export type ReservationState = z.infer<typeof reservationStateSchema>;
export type CreateStayRequest = z.input<typeof createStayRequest>;
export type UpdateStayStateRequest = z.input<typeof updateStayStateRequest>;
export type StayDto = z.infer<typeof stayDto>;
export type StayState = z.infer<typeof stayStateSchema>;
export type AvailabilityDto = z.infer<typeof availabilityDto>;
export type PlanningDto = z.infer<typeof planningDto>;
export type PlanningCellDto = z.infer<typeof planningCellDto>;
export type CreateRoomBlockRequest = z.input<typeof createRoomBlockRequest>;
export type ReleaseRoomBlockRequest = z.input<typeof releaseRoomBlockRequest>;
export type RoomBlockDto = z.infer<typeof roomBlockDto>;
export type FolioStatus = z.infer<typeof folioStatusSchema>;
export type FolioMovementType = z.infer<typeof folioMovementTypeSchema>;
export type FolioMovementSource = z.infer<typeof folioMovementSourceSchema>;
export type FolioMovementDto = z.infer<typeof folioMovementDto>;
export type FolioDto = z.infer<typeof folioDto>;
export type OpenFolioRequest = z.input<typeof openFolioRequest>;
export type AddFolioMovementRequest = z.input<typeof addFolioMovementRequest>;
export type CloseFolioRequest = z.input<typeof closeFolioRequest>;
export type TaskType = z.infer<typeof taskTypeSchema>;
export type TaskState = z.infer<typeof taskStateSchema>;
export type TaskOrigin = z.infer<typeof taskOriginSchema>;
export type TaskDto = z.infer<typeof taskDto>;
export type CreateTaskRequest = z.input<typeof createTaskRequest>;
export type AssignTaskRequest = z.input<typeof assignTaskRequest>;
export type CompleteTaskRequest = z.input<typeof completeTaskRequest>;
export type MaintenancePriority = z.infer<typeof maintenancePrioritySchema>;
export type MaintenanceState = z.infer<typeof maintenanceStateSchema>;
export type MaintenanceTicketDto = z.infer<typeof maintenanceTicketDto>;
export type CreateMaintenanceTicketRequest = z.input<typeof createMaintenanceTicketRequest>;
export type UpdateMaintenanceTicketRequest = z.input<typeof updateMaintenanceTicketRequest>;
export type HoldState = z.infer<typeof holdStateSchema>;
export type PublicHotelDto = z.infer<typeof publicHotelDto>;
export type PublicAvailabilityDto = z.infer<typeof publicAvailabilityDto>;
export type CreateHoldRequest = z.input<typeof createHoldRequest>;
export type BookingHoldDto = z.infer<typeof bookingHoldDto>;
export type CreatePublicBookingRequest = z.input<typeof createPublicBookingRequest>;
export type PublicBookingDto = z.infer<typeof publicBookingDto>;
export type PaymentStatus = z.infer<typeof paymentStatusSchema>;
export type PaymentDto = z.infer<typeof paymentDto>;
export type ReservationPaymentDto = z.infer<typeof reservationPaymentDto>;
export type CancellationQuoteDto = z.infer<typeof cancellationQuoteDto>;
export type ChannelPushRequest = z.input<typeof channelPushRequest>;
export type ChannelPushDto = z.infer<typeof channelPushDto>;
export type ChannelPushResultDto = z.infer<typeof channelPushResultDto>;
export type IcalFeedDto = z.infer<typeof icalFeedDto>;
export type CreateIcalExportRequest = z.input<typeof createIcalExportRequest>;
export type CreateIcalExportResponse = z.infer<typeof createIcalExportResponse>;
export type CreateIcalImportRequest = z.input<typeof createIcalImportRequest>;
export type IcalSyncResultDto = z.infer<typeof icalSyncResultDto>;
export type GoogleFeedDto = z.infer<typeof googleFeedDto>;
export type CreateGoogleFeedRequest = z.input<typeof createGoogleFeedRequest>;
export type CreateGoogleFeedResponse = z.infer<typeof createGoogleFeedResponse>;
export type GooglePricesRequest = z.infer<typeof googlePricesQuery>;
export type ChannelReservationRequest = z.input<typeof channelReservationRequest>;
export type ChannelReservationResponse = z.infer<typeof channelReservationResponse>;
export type ChannelCancelRequest = z.input<typeof channelCancelRequest>;
export type AnalyticsDto = z.infer<typeof analyticsDto>;
export type GuestDto = z.infer<typeof guestDto>;
export type CreateGuestRequest = z.input<typeof createGuestRequest>;
export type UpdateGuestRequest = z.input<typeof updateGuestRequest>;
export type SetGuestConsentRequest = z.input<typeof setGuestConsentRequest>;
export type AnalyticsDayDto = z.infer<typeof analyticsDayDto>;
export type AnalyticsPaceDto = z.infer<typeof analyticsPaceDto>;
export type GuestRequestDto = z.infer<typeof guestRequestDto>;
export type StayPortalDto = z.infer<typeof stayPortalDto>;
export type StayPortalOfferDto = z.infer<typeof stayPortalOfferDto>;
export type StayPortalPurchaseDto = z.infer<typeof stayPortalPurchaseDto>;
export type PortalUpsellPurchaseRequest = z.input<typeof portalUpsellPurchaseRequest>;
export type SendGuestMessageRequest = z.input<typeof sendGuestMessageRequest>;
export type GuestMessageDto = z.infer<typeof guestMessageDto>;
export type AiSuggestionDto = z.infer<typeof aiSuggestionDto>;
export type AiDraftRequest = z.input<typeof aiDraftRequest>;
export type UpsellOfferDto = z.infer<typeof upsellOfferDto>;
export type CreateUpsellOfferRequest = z.input<typeof createUpsellOfferRequest>;
export type SellUpsellRequest = z.input<typeof sellUpsellRequest>;
export type UpsellSaleDto = z.infer<typeof upsellSaleDto>;
export type OrganizationDto = z.infer<typeof organizationDto>;
export type PropertyGrantDto = z.infer<typeof propertyGrantDto>;
export type OrganizationPropertyKpiDto = z.infer<typeof organizationPropertyKpiDto>;
export type GrantPropertyRequest = z.input<typeof grantPropertyRequest>;
export type ConsentCodeDto = z.infer<typeof consentCodeDto>;
export type PortalPreferencesRequest = z.input<typeof portalPreferencesRequest>;
export type CreatePortalRequest = z.input<typeof createPortalRequest>;
export type ResolveGuestRequestRequest = z.input<typeof resolveGuestRequestRequest>;
export type AuditEntryDto = z.infer<typeof auditEntryDto>;
export type UserRole = z.infer<typeof userRoleSchema>;
export type UserDto = z.infer<typeof userDto>;
export type CreateUserRequest = z.input<typeof createUserRequest>;
export type UpdateUserStatusRequest = z.input<typeof updateUserStatusRequest>;
export type UserInviteDto = z.infer<typeof userInviteDto>;
export type InviteStatus = z.infer<typeof inviteStatusSchema>;
export type CreateUserInviteRequest = z.input<typeof createUserInviteRequest>;
export type AcceptUserInviteRequest = z.input<typeof acceptUserInviteRequest>;
export type UserInviteCreatedDto = z.infer<typeof userInviteCreatedDto>;
export type UserSessionDto = z.infer<typeof userSessionDto>;
export type UserSessionStatus = z.infer<typeof userSessionStatusSchema>;
export type RevokeUserSessionsRequest = z.input<typeof revokeUserSessionsRequest>;
export type UserSessionsRevokedDto = z.infer<typeof userSessionsRevokedDto>;
export type UserStatus = z.infer<typeof userStatusSchema>;
export type LoginRequest = z.infer<typeof loginRequest>;
export type LoginResponse = z.infer<typeof loginResponse>;
export type EventDto = z.infer<typeof eventDto>;
export type CloseBusinessDateRequest = z.input<typeof closeBusinessDateRequest>;
export type CloseRunDto = z.infer<typeof closeRunDto>;
export type MeDto = z.infer<typeof meDto>;
export type CreateRatePlanRequest = z.input<typeof createRatePlanRequest>;
export type RatePlanDto = z.infer<typeof ratePlanDto>;
export type DateRateDto = z.infer<typeof dateRateDto>;
export type CalendarPriceChangeRequest = z.input<typeof calendarPriceChangeRequest>;
export type CalendarRestrictionChangeRequest = z.input<typeof calendarRestrictionChangeRequest>;
export type CalendarBatchRequest = z.input<typeof calendarBatchRequest>;
export type CalendarBatchPayload = z.infer<typeof calendarBatchRequest>;
export type CalendarApplyRequest = z.input<typeof calendarApplyRequest>;
export type CalendarApplyPayload = z.infer<typeof calendarApplyRequest>;
export type CalendarBatchAction = z.infer<typeof calendarBatchActionSchema>;
export type CalendarPriceNightDto = z.infer<typeof calendarPriceNightDto>;
export type CalendarRestrictionOutcomeDto = z.infer<typeof calendarRestrictionOutcomeDto>;
export type CalendarBatchSummaryDto = z.infer<typeof calendarBatchSummaryDto>;
export type CalendarPreviewDto = z.infer<typeof calendarPreviewDto>;
export type CalendarApplyResultDto = z.infer<typeof calendarApplyResultDto>;
export type RateQuoteNightDto = z.infer<typeof rateQuoteNightDto>;
export type RateQuoteDto = z.infer<typeof rateQuoteDto>;
export type RateAdjustmentDto = z.infer<typeof rateAdjustmentDto>;
export type CreateRateAdjustmentRequest = z.input<typeof createRateAdjustmentRequest>;
export type QuoteAdjustmentLineDto = z.infer<typeof quoteAdjustmentLineDto>;
export type GroupBlockStatus = z.infer<typeof groupBlockStatusSchema>;
export type GroupBlockRoomDto = z.infer<typeof groupBlockRoomDto>;
export type GroupBlockDto = z.infer<typeof groupBlockDto>;
export type CreateGroupBlockRequest = z.input<typeof createGroupBlockRequest>;
export type GroupPickupRequest = z.input<typeof groupPickupRequest>;
export type GroupRoomingListRequest = z.input<typeof groupRoomingListRequest>;
export type GroupPickupResultDto = z.infer<typeof groupPickupResultDto>;
export type ReleaseGroupBlockRequest = z.input<typeof releaseGroupBlockRequest>;

export type GenerateRevenueSuggestionsRequest = z.input<typeof generateRevenueSuggestionsRequest>;
export type RevenueSuggestionDto = z.infer<typeof revenueSuggestionDto>;
export type RestrictionSuggestionDto = z.infer<typeof restrictionSuggestionDto>;

// ---------------------------------------------------------------------------
// Operational reports (T3.9, FR-17/22) — housekeeping, forecast, segments
// ---------------------------------------------------------------------------
export const operationsReportDto = z.object({
  from: isoDate,
  to: isoDate,
  housekeeping: z.object({
    total: z.number().int(),
    pending: z.number().int(),
    inProgress: z.number().int(),
    done: z.number().int(),
    avgCompletionHours: z.number().nullable(), // null when nothing was completed in the window
    byAssignee: z.array(z.object({ userId: uuid.nullable(), name: z.string(), done: z.number().int() }))
  }),
  forecast: z.object({
    horizonDays: z.number().int(),
    bookedNights: z.number().int(),
    projectedNightsLow: z.number().int(),
    projectedNightsHigh: z.number().int(),
    availableNights: z.number().int(),
    method: z.string(), // how the estimate was derived; on-the-books vs estimated are separate
    generatedAt: isoDateTime,
    byDay: z.array(
      z.object({
        date: isoDate,
        bookedNights: z.number().int(),
        lowNights: z.number().int(),
        highNights: z.number().int(),
        availableNights: z.number().int()
      })
    )
  }),
  segments: z.array(
    z.object({
      segment: z.enum(["direct", "booking_engine", "group"]),
      reservations: z.number().int(),
      roomNights: z.number().int(),
      revenue: moneyDto
    })
  )
});

export type OperationsReportDto = z.infer<typeof operationsReportDto>;

// ---------------------------------------------------------------------------
// Deterministic automation (T4.1, FR-23) — rules, runs, kill switch
// ---------------------------------------------------------------------------
// FR-23-03: a rule triggers either on an outbox event or on a calendar day
// derived from a reservation date (`anchor` + `offsetDays`, negative = before).
export const automationTriggerKindSchema = z.enum(["event", "date_relative"]);
export type AutomationTriggerKind = z.infer<typeof automationTriggerKindSchema>;
export const automationDateAnchorSchema = z.enum(["arrival", "departure"]);
export type AutomationDateAnchor = z.infer<typeof automationDateAnchorSchema>;

/** Synthetic outbox event the worker materializes for relative-date triggers. */
export const AUTOMATION_DATE_DUE_EVENT = "automation.date_due";
export const RELATIVE_TRIGGER_MIN_OFFSET_DAYS = -30;
export const RELATIVE_TRIGGER_MAX_OFFSET_DAYS = 30;
/** FR-23-09: ceiling for the per-rule daily action budget. */
export const AUTOMATION_MAX_RUNS_PER_DAY_CEILING = 1000;

export const automationRuleDto = z.object({
  id: uuid,
  name: z.string(),
  eventType: z.string(),
  triggerKind: automationTriggerKindSchema,
  anchor: automationDateAnchorSchema.nullable(),
  offsetDays: z.number().int().nullable(),
  taskType: taskTypeSchema,
  title: z.string(),
  enabled: z.boolean(),
  maxRunsPerDay: z.number().int().nullable(),
  version: z.number().int(),
  createdAt: isoDateTime
});

export const createAutomationRuleRequest = z
  .object({
    name: z.string().min(2).max(120),
    // 'event' (default) requires an outbox event; 'date_relative' requires anchor + offsetDays.
    triggerKind: automationTriggerKindSchema.default("event"),
    eventType: z.string().min(3).max(80).optional(), // outbox event, e.g. reservation.confirmed
    anchor: automationDateAnchorSchema.optional(),
    offsetDays: z.number().int().min(RELATIVE_TRIGGER_MIN_OFFSET_DAYS).max(RELATIVE_TRIGGER_MAX_OFFSET_DAYS).optional(),
    // FR-23-09: optional daily action budget (null/omitted = unlimited).
    maxRunsPerDay: z.number().int().min(1).max(AUTOMATION_MAX_RUNS_PER_DAY_CEILING).nullable().optional(),
    taskType: taskTypeSchema,
    title: z.string().min(2).max(200)
  })
  .superRefine((value, ctx) => {
    if (value.triggerKind === "event") {
      if (!value.eventType) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["eventType"], message: "event rules require an eventType" });
      }
      if (value.anchor !== undefined || value.offsetDays !== undefined) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["anchor"], message: "event rules do not accept anchor/offsetDays" });
      }
      return;
    }
    if (!value.anchor) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["anchor"], message: "date_relative rules require anchor (arrival|departure)" });
    }
    if (value.offsetDays === undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["offsetDays"], message: "date_relative rules require offsetDays" });
    }
  });

export const updateAutomationRuleRequest = z.object({ enabled: z.boolean() });

// FR-23-08: 'failed' runs are retried with backoff until max attempts, then
// sit in the error queue as 'dead' awaiting an explicit operator retry.
export const automationRunStatusSchema = z.enum(["executed", "skipped", "failed", "dead"]);
export type AutomationRunStatus = z.infer<typeof automationRunStatusSchema>;

export const automationRunDto = z.object({
  id: uuid,
  ruleId: uuid,
  ruleName: z.string(),
  ruleVersion: z.number().int(),
  eventId: z.number().int(),
  eventType: z.string(),
  aggregateId: uuid,
  status: automationRunStatusSchema,
  detail: z.string().nullable(),
  taskId: uuid.nullable(),
  attempts: z.number().int(),
  nextAttemptAt: isoDateTime.nullable(),
  lastError: z.string().nullable(),
  createdAt: isoDateTime
});

export const automationDispatchResultDto = z.object({
  processedEvents: z.number().int(),
  executed: z.number().int(),
  skipped: z.number().int(),
  failed: z.number().int(),
  runs: z.array(automationRunDto)
});

export const automationSimulationDto = z.object({
  ruleId: uuid,
  eventId: z.number().int(),
  wouldRun: z.boolean(),
  taskTitle: z.string().nullable(),
  reason: z.string()
});

export const automationSettingsDto = z.object({
  paused: z.boolean(),
  updatedAt: isoDateTime.nullable()
});

export const automationDispatchRequest = z.object({ eventId: z.number().int().positive().optional() });
export const automationSimulateRequest = z.object({ eventId: z.number().int().positive() });
export const updateAutomationSettingsRequest = z.object({ paused: z.boolean() });

export type AutomationRuleDto = z.infer<typeof automationRuleDto>;
export type CreateAutomationRuleRequest = z.input<typeof createAutomationRuleRequest>;
export type UpdateAutomationRuleRequest = z.input<typeof updateAutomationRuleRequest>;
export type AutomationRunDto = z.infer<typeof automationRunDto>;
export type AutomationDispatchResultDto = z.infer<typeof automationDispatchResultDto>;
export type AutomationSimulationDto = z.infer<typeof automationSimulationDto>;
export type AutomationSettingsDto = z.infer<typeof automationSettingsDto>;

export type AutomationDispatchRequest = z.input<typeof automationDispatchRequest>;
export type AutomationSimulateRequest = z.input<typeof automationSimulateRequest>;
export type UpdateAutomationSettingsRequest = z.input<typeof updateAutomationSettingsRequest>;

// ---------------------------------------------------------------------------
// Public API + outgoing webhooks (T4.2, FR-25-04/05, FR-25-06)
// ---------------------------------------------------------------------------
// The public API is versioned under /v1, authenticated with an API key that
// carries explicit scopes. Webhook endpoints are registered per tenant, receive
// signed deliveries and keep a retry/replay log. Nothing here uses a third-party
// provider: an endpoint is an HTTP(S) URL chosen by the hotel.

export const API_SCOPES = [
  "reservations:read",
  "reservations:write",
  "availability:read",
  "rooms:read"
] as const;

export const apiScopeSchema = z.enum(API_SCOPES);
export type ApiScope = z.infer<typeof apiScopeSchema>;

export const apiKeyDto = z.object({
  id: uuid,
  name: z.string(),
  prefix: z.string(),
  scopes: z.array(apiScopeSchema),
  createdAt: isoDateTime,
  lastUsedAt: isoDateTime.nullable(),
  revokedAt: isoDateTime.nullable()
});

export const createdApiKeyDto = apiKeyDto.extend({
  /** Full key — returned exactly once, never stored in clear text. */
  key: z.string()
});

export const createApiKeyRequest = z.object({
  name: z.string().min(2).max(120),
  scopes: z.array(apiScopeSchema).min(1)
});

export const publicRoomDto = z.object({
  id: uuid,
  name: z.string(),
  baseRate: moneyDto,
  technicalState: technicalStateSchema
});

export const publicReservationDto = z.object({
  id: uuid,
  roomId: uuid,
  guestName: z.string(),
  checkIn: isoDate,
  checkOut: isoDate,
  state: reservationStateSchema,
  price: moneyDto.nullable(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime
});

export const publicReservationPageDto = z.object({
  data: z.array(publicReservationDto),
  page: z.number().int(),
  limit: z.number().int(),
  total: z.number().int(),
  hasMore: z.boolean()
});

export const publicRoomPageDto = z.object({
  data: z.array(publicRoomDto),
  page: z.number().int(),
  limit: z.number().int(),
  total: z.number().int(),
  hasMore: z.boolean()
});

export const publicAvailabilityQuery = z
  .object({ from: isoDate, to: isoDate, roomId: uuid.optional() })
  .refine((q) => q.to > q.from, { message: "to must be after from" });

/** Outbox event types a tenant may subscribe a webhook to (T4.2). */
export const WEBHOOK_EVENT_TYPES = [
  "reservation.created",
  "reservation.confirmed",
  "reservation.cancelled",
  "reservation.no_show",
  "reservation.completed",
  "stay.created",
  "stay.in_house",
  "stay.finished",
  "payment.succeeded",
  "business_date.closed"
] as const;

export const webhookEventTypeSchema = z.enum(WEBHOOK_EVENT_TYPES);

export const webhookEndpointDto = z.object({
  id: uuid,
  url: z.string(),
  description: z.string().nullable(),
  events: z.array(z.string()),
  enabled: z.boolean(),
  secretHint: z.string(),
  createdAt: isoDateTime,
  rotatedAt: isoDateTime.nullable(),
  lastDeliveryAt: isoDateTime.nullable(),
  lastDeliveryStatus: z.enum(["pending", "delivered", "failed"]).nullable()
});

export const createWebhookEndpointRequest = z.object({
  url: z
    .string()
    .url()
    .max(500)
    .refine((value) => value.startsWith("https://") || value.startsWith("http://"), {
      message: "endpoint must be an http(s) URL"
    }),
  description: z.string().max(200).optional(),
  events: z.array(z.string().min(3).max(80)).min(1)
});

export const updateWebhookEndpointRequest = z.object({ enabled: z.boolean() });

export const webhookSecretDto = z.object({
  endpointId: uuid,
  secret: z.string()
});

export const webhookDeliveryDto = z.object({
  id: uuid,
  endpointId: uuid,
  endpointUrl: z.string(),
  eventId: z.number().int(),
  eventType: z.string(),
  aggregateId: uuid,
  status: z.enum(["pending", "delivered", "failed"]),
  attempts: z.number().int(),
  maxAttempts: z.number().int(),
  responseStatus: z.number().int().nullable(),
  lastError: z.string().nullable(),
  replayOf: uuid.nullable(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
  deliveredAt: isoDateTime.nullable()
});

export const webhookDispatchResultDto = z.object({
  enqueued: z.number().int(),
  attempted: z.number().int(),
  delivered: z.number().int(),
  retrying: z.number().int(),
  failed: z.number().int()
});

export type ApiKeyDto = z.infer<typeof apiKeyDto>;
export type CreatedApiKeyDto = z.infer<typeof createdApiKeyDto>;
export type CreateApiKeyRequest = z.input<typeof createApiKeyRequest>;
export type PublicRoomDto = z.infer<typeof publicRoomDto>;
export type PublicReservationDto = z.infer<typeof publicReservationDto>;
export type PublicReservationPageDto = z.infer<typeof publicReservationPageDto>;
export type PublicRoomPageDto = z.infer<typeof publicRoomPageDto>;
export type WebhookEndpointDto = z.infer<typeof webhookEndpointDto>;
export type CreateWebhookEndpointRequest = z.input<typeof createWebhookEndpointRequest>;
export type UpdateWebhookEndpointRequest = z.input<typeof updateWebhookEndpointRequest>;
export type WebhookSecretDto = z.infer<typeof webhookSecretDto>;
export type WebhookDeliveryDto = z.infer<typeof webhookDeliveryDto>;
export type WebhookDispatchResultDto = z.infer<typeof webhookDispatchResultDto>;

export type RestrictionChannel = z.infer<typeof restrictionChannelSchema>;
export type RestrictionCode = z.infer<typeof restrictionCodeSchema>;
export type RestrictionViolationDto = z.infer<typeof restrictionViolationDto>;
export type DateRestrictionDto = z.infer<typeof dateRestrictionDto>;
export type UpsertDateRestrictionRequest = z.input<typeof upsertDateRestrictionRequest>;
export type DateRestrictionCheckDto = z.infer<typeof dateRestrictionCheckDto>;

// ---------------------------------------------------------------------------
// Legacy migration (X.4, E2E-15) — canonical export envelope + analysis DTOs
// ---------------------------------------------------------------------------
// The envelope is the contract an export must satisfy to be analysed. It is
// deliberately explicit: nightly detail per reservation (BR-07), a legacy total
// per reservation (BR-09) and the totals the old system declares, so the dry run
// can prove the two reconcile before anyone approves a cutover.

export const LEGACY_EXPORT_FORMAT = 'resmart.legacy-export/1';

export const legacyRoom = z.object({
  code: z.string().min(1).max(40),
  name: z.string().min(1).max(120),
  baseRateMinor: z.number().int().nonnegative()
});

export const legacyRatePlan = z.object({
  code: z.string().min(1).max(40),
  roomCode: z.string().min(1).max(40).nullable(),
  name: z.string().min(1).max(120),
  amountMinor: z.number().int().nonnegative(),
  validFrom: isoDate,
  validTo: isoDate,
  daysOfWeek: z.array(z.number().int().min(0).max(6)).optional()
});

export const legacyGuest = z.object({
  code: z.string().min(1).max(40),
  firstName: z.string().min(1).max(120),
  lastName: z.string().min(1).max(120),
  email: z.string().email().nullable(),
  phone: z.string().max(40).nullable(),
  marketingConsent: z.boolean().optional()
});

export const legacyNight = z.object({ date: isoDate, amountMinor: z.number().int().nonnegative() });

export const legacyReservation = z.object({
  code: z.string().min(1).max(60),
  roomCode: z.string().min(1).max(40),
  guestCode: z.string().min(1).max(40).nullable(),
  guestName: z.string().min(1).max(200),
  checkIn: isoDate,
  checkOut: isoDate,
  state: z.enum(['provisional', 'confirmed', 'cancelled', 'no_show', 'completed']),
  totalMinor: z.number().int().nonnegative(),
  currency: currencyCode.optional(),
  nightly: z.array(legacyNight).min(1)
});

export const legacyOpenBalance = z.object({ reservationCode: z.string().min(1).max(60), balanceMinor: z.number().int() });
export const legacyPayment = z.object({ reservationCode: z.string().min(1).max(60), amountMinor: z.number().int() });

export const legacyExportEnvelope = z.object({
  format: z.literal(LEGACY_EXPORT_FORMAT),
  property: z.object({ name: z.string().min(1).max(200), timezone: z.string().min(1), currency: currencyCode }),
  rooms: z.array(legacyRoom),
  ratePlans: z.array(legacyRatePlan).default([]),
  guests: z.array(legacyGuest),
  reservations: z.array(legacyReservation),
  openBalances: z.array(legacyOpenBalance).default([]),
  payments: z.array(legacyPayment).default([]),
  totals: z.object({ receivableMinor: z.number().int(), paymentsMinor: z.number().int() })
});

export const migrationIssueDto = z.object({
  severity: z.enum(['blocking', 'warning']),
  code: z.string(),
  entity: z.string(),
  ref: z.string(),
  message: z.string()
});

export const migrationSummaryDto = z.object({
  rooms: z.number().int(),
  ratePlans: z.number().int(),
  guests: z.number().int(),
  reservations: z.number().int(),
  nights: z.number().int(),
  openBalances: z.number().int(),
  payments: z.number().int()
});

export const migrationReconciliationDto = z.object({
  declaredReceivableMinor: z.number().int(),
  computedReceivableMinor: z.number().int(),
  receivableDifferenceMinor: z.number().int(),
  declaredPaymentsMinor: z.number().int(),
  computedPaymentsMinor: z.number().int(),
  paymentsDifferenceMinor: z.number().int(),
  matched: z.boolean()
});

export const migrationAppliedCountsDto = z.object({
  roomsCreated: z.number().int(),
  roomsReused: z.number().int(),
  guestsCreated: z.number().int(),
  guestsReused: z.number().int(),
  reservations: z.number().int(),
  rateNights: z.number().int(),
  stays: z.number().int(),
  folios: z.number().int(),
  openingBalanceMinor: z.number().int(),
  openingBalancesSkipped: z.number().int()
});

export const migrationRunDto = z.object({
  id: uuid,
  sourceLabel: z.string(),
  format: z.string(),
  payloadSha256: z.string(),
  status: z.enum(['dry_run', 'approved', 'applied']),
  blockingCount: z.number().int(),
  warningCount: z.number().int(),
  summary: migrationSummaryDto,
  issues: z.array(migrationIssueDto),
  reconciliation: migrationReconciliationDto,
  createdBy: uuid.nullable(),
  createdAt: isoDateTime,
  approvedBy: uuid.nullable(),
  approvedAt: isoDateTime.nullable(),
  approvalNote: z.string().nullable(),
  appliedBy: uuid.nullable(),
  appliedAt: isoDateTime.nullable(),
  applyNote: z.string().nullable(),
  appliedCounts: migrationAppliedCountsDto.nullable()
});

export const createMigrationDryRunRequest = z.object({
  sourceLabel: z.string().min(1).max(120),
  envelope: legacyExportEnvelope
});

export const approveMigrationRequest = z.object({ note: z.string().min(3).max(500) });

/**
 * APPLY phase (X.4b): the approved envelope is presented again, never reloaded
 * from storage, so the write must hash to the sha256 the dry run reconciled.
 */
export const applyMigrationRequest = z.object({
  envelope: legacyExportEnvelope,
  note: z.string().min(3).max(500)
});

export type LegacyExportEnvelope = z.infer<typeof legacyExportEnvelope>;
export type MigrationIssueDto = z.infer<typeof migrationIssueDto>;
export type MigrationSummaryDto = z.infer<typeof migrationSummaryDto>;
export type MigrationReconciliationDto = z.infer<typeof migrationReconciliationDto>;
export type MigrationRunDto = z.infer<typeof migrationRunDto>;
export type CreateMigrationDryRunRequest = z.input<typeof createMigrationDryRunRequest>;
export type ApproveMigrationRequest = z.input<typeof approveMigrationRequest>;
export type ApplyMigrationRequest = z.input<typeof applyMigrationRequest>;
export type MigrationAppliedCountsDto = z.infer<typeof migrationAppliedCountsDto>;

// ---------------------------------------------------------------------------
// Integration console — connector health (FR-25-06)
// ---------------------------------------------------------------------------
// Each connector reports what its own log says: attempts and failures in the last
// 24 hours, the last success/failure and the last error. 'off' is not used yet:
// every adapter in this product has an offline sandbox that always answers.

export const CONNECTOR_KEYS = ['siteminder_ari', 'resend_email', 'openai_ai', 'stripe_payments', 'webhooks'] as const;
export const connectorKeySchema = z.enum(CONNECTOR_KEYS);
export const connectorModeSchema = z.enum(['sandbox', 'live']);
export const connectorHealthSchema = z.enum(['ok', 'degraded', 'paused', 'off']);

export const connectorDto = z.object({
  key: connectorKeySchema,
  label: z.string(),
  mode: connectorModeSchema,
  pausable: z.boolean(),
  enabled: z.boolean(),
  state: connectorHealthSchema,
  pausedReason: z.string().nullable(),
  pausedAt: isoDateTime.nullable(),
  lastEventAt: isoDateTime.nullable(),
  lastSuccessAt: isoDateTime.nullable(),
  lastFailureAt: isoDateTime.nullable(),
  lastError: z.string().nullable(),
  /** Hours since the last successful event, None when there is no success yet. */
  hoursSinceSuccess: z.number().nullable(),
  attempts24h: z.number().int().nonnegative(),
  failures24h: z.number().int().nonnegative()
});

export const updateConnectorRequest = z.object({
  enabled: z.boolean(),
  reason: z.string().trim().min(3).max(200)
});

export type ConnectorKey = z.infer<typeof connectorKeySchema>;
export type ConnectorDto = z.infer<typeof connectorDto>;
export type UpdateConnectorRequest = z.infer<typeof updateConnectorRequest>;
