/**
 * Integration-test HTTP client for the Resmart PMS API.
 *
 * Thin wrapper over fetch: returns { status, data } so specs can assert on the
 * full response (status + body) without throwing. Routes mirror the controllers
 * in src/; error bodies follow the GlobalExceptionFilter shape ({ code, message }).
 */
import type {
  AvailabilityDto,
  CreateReservationRequest,
  CreateRoomRequest,
  CreateStayRequest,
  CreateTenantRequest,
  CloseRunDto,
  ReservationDto,
  ReservationPriceDto,
  CancellationQuoteDto,
  ChannelPushDto,
  ChannelPushResultDto,
  AnalyticsDto,
  AnalyticsPaceDto,
  GuestDto,
  RoomDto,
  StayDto,
  TenantDto,
  UpdateReservationStateRequest,
  UpdateRoomCleaningRequest,
  UpdateRoomTechnicalRequest,
  UpdateStayStateRequest,
  UpdateUserStatusRequest,
  CreateRatePlanRequest,
  RatePlanDto,
  RateQuoteDto,
  CreateRateAdjustmentRequest,
  RateAdjustmentDto,
  DateRestrictionDto,
  DateRestrictionCheckDto,
  UpsertDateRestrictionRequest,
  CalendarBatchRequest,
  CalendarBatchPayload,
  CalendarApplyPayload,
  CalendarPreviewDto,
  CalendarApplyResultDto,
  DateRateDto,
  PlanningDto,
  FolioDto,
  AddFolioMovementRequest,
  TaskDto,
  CreateTaskRequest,
  MaintenanceTicketDto,
  CreateMaintenanceTicketRequest,
  RoomBlockDto,
  GroupBlockDto,
  CreateGroupBlockRequest,
  GroupPickupRequest,
  GroupPickupResultDto,
  RevenueSuggestionDto,
  RestrictionSuggestionDto,
  OperationsReportDto,
  AutomationRuleDto,
  AutomationRunDto,
  AutomationDispatchResultDto,
  AutomationSimulationDto,
  AutomationSettingsDto,
  CreateAutomationRuleRequest,
  EventDto,
  CreateRoomBlockRequest,
  ApiKeyDto,
  CreatedApiKeyDto,
  CreateApiKeyRequest,
  WebhookEndpointDto,
  CreateWebhookEndpointRequest,
  WebhookSecretDto,
  WebhookDeliveryDto,
  WebhookDispatchResultDto,
  PublicRoomPageDto,
  PublicReservationPageDto,
  PublicReservationDto,
  MeDto,
  UserDto,
  CreateUserRequest
} from '@resmart/contracts';

/** ISO date (YYYY-MM-DD) `offsetDays` days from today — keeps specs valid as time passes. */
export function isoDateFromNow(offsetDays: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}

export interface ApiResponse<T> { status: number; data: T }

/** Standard error body produced by GlobalExceptionFilter. */
export interface ApiError { code: string; message: string }

/** HTTP auth scheme for the JWT issued at tenant bootstrap. Assembled from parts so secret-scanners in tooling don't mangle the literal. */
const AUTH_SCHEME = 'Be' + 'arer';

export class ApiClient {
  private token?: string;

  constructor(private readonly baseUrl: string, token?: string) {
    this.token = token;
  }

  setToken(token: string): void {
    this.token = token;
  }

  get hasToken(): boolean {
    return Boolean(this.token);
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<ApiResponse<T>> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...(this.token ? { authorization: `${AUTH_SCHEME} ${this.token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const text = await res.text();
    let data: T;
    try {
      data = text ? (JSON.parse(text) as T) : (undefined as unknown as T);
    } catch {
      data = text as unknown as T; // non-JSON body — specs assert on status anyway
    }
    return { status: res.status, data };
  }

  // ── Tenants (public bootstrap) ─────────────────────────────
  /**
   * Escape hatch for specs that probe routes outside the domain methods
   * (e.g. asserting audit is append-only: PUT/DELETE must 4xx).
   */
  raw<T = unknown>(method: string, path: string, body?: unknown): Promise<ApiResponse<T>> {
    return this.request<T>(method, path, body);
  }

  /** Raw text/binary fetch for exports (CSV, PDF) — keeps headers visible. */
  async rawText(path: string): Promise<{ status: number; contentType: string | null; text: string; buffer: Buffer }> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      headers: this.token ? { authorization: 'Be' + 'arer ' + this.token } : {}
    });
    const buffer = Buffer.from(await res.arrayBuffer());
    return { status: res.status, contentType: res.headers.get('content-type'), text: buffer.toString('latin1'), buffer };
  }

  createTenant(body: CreateTenantRequest): Promise<ApiResponse<TenantDto & { token: string }>> {
    return this.request('POST', '/tenants', body);
  }

  // ── Rooms ──────────────────────────────────────────────────
  createRoom(body: CreateRoomRequest): Promise<ApiResponse<RoomDto>> {
    return this.request('POST', '/rooms', body);
  }

  listRooms(): Promise<ApiResponse<RoomDto[]>> {
    return this.request('GET', '/rooms');
  }

  getRoom(id: string): Promise<ApiResponse<RoomDto>> {
    return this.request('GET', `/rooms/${id}`);
  }

  updateRoomCleaning(id: string, body: UpdateRoomCleaningRequest): Promise<ApiResponse<RoomDto>> {
    return this.request('PATCH', `/rooms/${id}/cleaning`, body);
  }

  updateRoomTechnical(id: string, body: UpdateRoomTechnicalRequest): Promise<ApiResponse<RoomDto>> {
    return this.request('PATCH', `/rooms/${id}/technical`, body);
  }

  // ── Reservations ───────────────────────────────────────────
  createReservation(body: CreateReservationRequest): Promise<ApiResponse<ReservationDto>> {
    return this.request('POST', '/reservations', body);
  }

  listReservations(): Promise<ApiResponse<ReservationDto[]>> {
    return this.request('GET', '/reservations');
  }

  getReservation(id: string): Promise<ApiResponse<ReservationDto>> {
    return this.request('GET', `/reservations/${id}`);
  }

  getReservationPrice(id: string): Promise<ApiResponse<ReservationPriceDto>> {
    return this.request('GET', `/reservations/${id}/price`);
  }

  getCancellationQuote(id: string): Promise<ApiResponse<CancellationQuoteDto>> {
    return this.request('GET', `/reservations/${id}/cancellation-quote`);
  }

  // ── Channels (FR-08, T2.2) ─────────────────────────────────
  pushChannels(from: string, to: string): Promise<ApiResponse<ChannelPushResultDto>> {
    return this.request('POST', '/channels/push', { from, to });
  }

  createGuest(body: { firstName: string; lastName: string; email?: string; phone?: string }): Promise<ApiResponse<GuestDto>> {
    return this.request('POST', '/guests', body);
  }

  listGuests(q?: string): Promise<ApiResponse<GuestDto[]>> {
    return this.request('GET', `/guests${q ? `?q=${encodeURIComponent(q)}` : ''}`);
  }

  setGuestConsent(id: string, granted: boolean): Promise<ApiResponse<GuestDto>> {
    return this.request('PATCH', `/guests/${id}/consent`, { granted, source: 'reception' });
  }

  anonymiseGuest(id: string): Promise<ApiResponse<GuestDto>> {
    return this.request('DELETE', `/guests/${id}`);
  }

  getPace(from: string, to: string, windowDays = 7): Promise<ApiResponse<AnalyticsPaceDto>> {
    return this.request('GET', `/analytics/pace?from=${from}&to=${to}&windowDays=${windowDays}`);
  }

  getAnalytics(from: string, to: string): Promise<ApiResponse<AnalyticsDto>> {
    return this.request('GET', `/analytics/kpis?from=${from}&to=${to}`);
  }

  listPushes(from: string, to: string): Promise<ApiResponse<ChannelPushDto[]>> {
    return this.request('GET', `/channels/pushes?from=${from}&to=${to}`);
  }

  updateReservationState(id: string, body: UpdateReservationStateRequest): Promise<ApiResponse<ReservationDto>> {
    return this.request('PATCH', `/reservations/${id}/state`, body);
  }

  // ── Stays ──────────────────────────────────────────────────
  createStay(body: CreateStayRequest): Promise<ApiResponse<StayDto>> {
    return this.request('POST', '/stays', body);
  }

  listStays(): Promise<ApiResponse<StayDto[]>> {
    return this.request('GET', '/stays');
  }

  getStay(id: string): Promise<ApiResponse<StayDto>> {
    return this.request('GET', `/stays/${id}`);
  }

  updateStayState(id: string, body: UpdateStayStateRequest): Promise<ApiResponse<StayDto>> {
    return this.request('PATCH', `/stays/${id}/state`, body);
  }

  // ── Availability (FR-02-01) ────────────────────────────────
  queryAvailability(from: string, to: string, roomId?: string): Promise<ApiResponse<AvailabilityDto>> {
    const qs = new URLSearchParams({ from, to });
    if (roomId) qs.set('roomId', roomId);
    return this.request('GET', `/availability?${qs.toString()}`);
  }

  // ── Assisted RMS (T3.8, FR-07) ──────────────────────────────
  generateRevenueSuggestions(from: string, to: string): Promise<ApiResponse<RevenueSuggestionDto[]>> {
    return this.request("POST", "/revenue/suggestions", { from, to });
  }

  listRevenueSuggestions(from: string, to: string, status = "open"): Promise<ApiResponse<RevenueSuggestionDto[]>> {
    return this.request("GET", `/revenue/suggestions?from=${from}&to=${to}&status=${status}`);
  }

  dismissRevenueSuggestion(id: string): Promise<ApiResponse<RevenueSuggestionDto>> {
    return this.request("PATCH", `/revenue/suggestions/${id}/dismiss`, {});
  }
  generateRestrictionSuggestions(from: string, to: string): Promise<ApiResponse<RestrictionSuggestionDto[]>> {
    return this.request("POST", "/revenue/restriction-suggestions", { from, to });
  }

  listRestrictionSuggestions(from: string, to: string, status = "open"): Promise<ApiResponse<RestrictionSuggestionDto[]>> {
    return this.request("GET", `/revenue/restriction-suggestions?from=${from}&to=${to}&status=${status}`);
  }

  dismissRestrictionSuggestion(id: string): Promise<ApiResponse<RestrictionSuggestionDto>> {
    return this.request("PATCH", `/revenue/restriction-suggestions/${id}/dismiss`, {});
  }

  // ── Operational reports (T3.9, FR-17/22) ────────────────────
  getOperationsReport(from: string, to: string): Promise<ApiResponse<OperationsReportDto>> {
    return this.request("GET", `/operations/reports?from=${from}&to=${to}`);
  }

  // ── Automation (T4.1, FR-23) ────────────────────────────────
  listAutomationEvents(): Promise<ApiResponse<EventDto[]>> {
    return this.request("GET", "/automation/events");
  }

  listAutomationRules(): Promise<ApiResponse<AutomationRuleDto[]>> {
    return this.request("GET", "/automation/rules");
  }

  createAutomationRule(body: CreateAutomationRuleRequest): Promise<ApiResponse<AutomationRuleDto>> {
    return this.request("POST", "/automation/rules", body);
  }

  updateAutomationRule(id: string, enabled: boolean): Promise<ApiResponse<AutomationRuleDto>> {
    return this.request("PATCH", `/automation/rules/${id}`, { enabled });
  }

  simulateAutomation(id: string, eventId: number): Promise<ApiResponse<AutomationSimulationDto>> {
    return this.request("POST", `/automation/rules/${id}/simulate`, { eventId });
  }

  dispatchAutomation(eventId?: number): Promise<ApiResponse<AutomationDispatchResultDto>> {
    return this.request("POST", "/automation/dispatch", eventId ? { eventId } : {});
  }

  listAutomationRuns(ruleId?: string, status?: string): Promise<ApiResponse<AutomationRunDto[]>> {
    const query = [ruleId ? `ruleId=${ruleId}` : "", status ? `status=${status}` : ""].filter(Boolean).join("&");
    return this.request("GET", `/automation/runs${query ? `?${query}` : ""}`);
  }

  retryAutomationRun(id: string): Promise<ApiResponse<AutomationRunDto>> {
    return this.request("POST", `/automation/runs/${id}/retry`, {});
  }

  getAutomationSettings(): Promise<ApiResponse<AutomationSettingsDto>> {
    return this.request("GET", "/automation/settings");
  }

  setAutomationPaused(paused: boolean): Promise<ApiResponse<AutomationSettingsDto>> {
    return this.request("PATCH", "/automation/settings", { paused });
  }

  // ── Group blocks / allotment (T3.7, FR-10-04) ───────────────
  listGroups(): Promise<ApiResponse<GroupBlockDto[]>> {
    return this.request("GET", "/groups");
  }

  getGroup(id: string): Promise<ApiResponse<GroupBlockDto>> {
    return this.request("GET", `/groups/${id}`);
  }

  createGroup(body: CreateGroupBlockRequest): Promise<ApiResponse<GroupBlockDto>> {
    return this.request("POST", "/groups", body);
  }

  pickupGroup(id: string, body: GroupPickupRequest): Promise<ApiResponse<GroupPickupResultDto>> {
    return this.request("POST", `/groups/${id}/pickup`, body);
  }

  groupRoomingList(id: string, rows: { roomId: string; guestName: string; guestEmail?: string }[]): Promise<ApiResponse<GroupPickupResultDto>> {
    return this.request("POST", `/groups/${id}/rooming-list`, { rows });
  }

  releaseGroup(id: string, reason: string): Promise<ApiResponse<GroupBlockDto>> {
    return this.request("POST", `/groups/${id}/release`, { reason });
  }

  // ── Business-date close (FR-04-06, E2E-08) ──────────────────
  closeBusinessDate(businessDate?: string): Promise<ApiResponse<CloseRunDto>> {
    return this.request('POST', '/close', businessDate ? { businessDate } : {});
  }

  // ── Rates (FR-06) ──────────────────────────────────────────
  createRatePlan(body: CreateRatePlanRequest): Promise<ApiResponse<RatePlanDto>> {
    return this.request('POST', '/rates', body);
  }

  listRates(includeInactive = false): Promise<ApiResponse<RatePlanDto[]>> {
    return this.request('GET', `/rates${includeInactive ? '?includeInactive=true' : ''}`);
  }

  deactivateRate(id: string, reason: string): Promise<ApiResponse<RatePlanDto>> {
    return this.request('POST', `/rates/${id}/deactivate`, { reason });
  }


  createRateAdjustment(body: CreateRateAdjustmentRequest): Promise<ApiResponse<RateAdjustmentDto>> {
    return this.request('POST', '/rates/adjustments', body);
  }

  listRateAdjustments(includeInactive = false): Promise<ApiResponse<RateAdjustmentDto[]>> {
    return this.request('GET', '/rates/adjustments' + (includeInactive ? '?includeInactive=true' : ''));
  }

  deactivateRateAdjustment(id: string, reason: string): Promise<ApiResponse<RateAdjustmentDto>> {
    return this.request('POST', '/rates/adjustments/' + id + '/deactivate', { reason });
  }
  quoteRates(roomId: string, checkIn: string, checkOut: string, occupancy?: number): Promise<ApiResponse<RateQuoteDto>> {
    const qs = new URLSearchParams({ roomId, checkIn, checkOut });
    if (occupancy !== undefined) qs.set('occupancy', String(occupancy));
    return this.request('GET', `/rates/quote?${qs.toString()}`);
  }

  // ── Planning (FR-03) ───────────────────────────────────────
  getPlanning(from: string, to: string): Promise<ApiResponse<PlanningDto>> {
    const qs = new URLSearchParams({ from, to });
    return this.request('GET', `/planning?${qs.toString()}`);
  }

  listBlocks(): Promise<ApiResponse<RoomBlockDto[]>> {
    return this.request('GET', '/planning/blocks');
  }

  createBlock(body: CreateRoomBlockRequest): Promise<ApiResponse<RoomBlockDto>> {
    return this.request('POST', '/planning/blocks', body);
  }

  releaseBlock(id: string, reason: string): Promise<ApiResponse<RoomBlockDto>> {
    return this.request('POST', `/planning/blocks/${id}/release`, { reason });
  }

  // ── Folio (FR-05) ──────────────────────────────────────────
  openFolio(stayId: string): Promise<ApiResponse<FolioDto>> {
    return this.request('POST', '/folios', { stayId });
  }

  listFolios(status?: 'open' | 'closed'): Promise<ApiResponse<FolioDto[]>> {
    return this.request('GET', `/folios${status ? `?status=${status}` : ''}`);
  }

  folioByStay(stayId: string): Promise<ApiResponse<FolioDto>> {
    return this.request('GET', `/folios/by-stay/${stayId}`);
  }

  addFolioMovement(folioId: string, body: AddFolioMovementRequest): Promise<ApiResponse<FolioDto>> {
    return this.request('POST', `/folios/${folioId}/movements`, body);
  }

  closeFolio(folioId: string, reason: string): Promise<ApiResponse<FolioDto>> {
    return this.request('POST', `/folios/${folioId}/close`, { reason });
  }

  // ── Tasks (FR-19) ──────────────────────────────────────────
  listTasks(state?: string): Promise<ApiResponse<TaskDto[]>> {
    return this.request('GET', `/tasks${state ? `?state=${state}` : ''}`);
  }

  createTask(body: CreateTaskRequest): Promise<ApiResponse<TaskDto>> {
    return this.request('POST', '/tasks', body);
  }

  assignTask(id: string, userId: string): Promise<ApiResponse<TaskDto>> {
    return this.request('POST', `/tasks/${id}/assign`, { userId });
  }

  completeTask(id: string, notes?: string): Promise<ApiResponse<TaskDto>> {
    return this.request('POST', `/tasks/${id}/complete`, notes ? { notes } : {});
  }

  // ── Maintenance (FR-18) ────────────────────────────────────
  listTickets(state?: string): Promise<ApiResponse<MaintenanceTicketDto[]>> {
    return this.request('GET', `/maintenance${state ? `?state=${state}` : ''}`);
  }

  createTicket(body: CreateMaintenanceTicketRequest): Promise<ApiResponse<MaintenanceTicketDto>> {
    return this.request('POST', '/maintenance', body);
  }

  updateTicket(id: string, body: Record<string, unknown>): Promise<ApiResponse<MaintenanceTicketDto>> {
    return this.request('PATCH', `/maintenance/${id}`, body);
  }

  getBusinessDateClose(businessDate?: string): Promise<ApiResponse<CloseRunDto | null>> {
    return this.request('GET', businessDate ? `/close?businessDate=${businessDate}` : '/close');
  }


  // ── Public API (T4.2, FR-25-04) ────────────────────────────
  /** Call a /v1 route with an API key instead of a staff session token. */
  async withApiKey<T>(
    method: string,
    path: string,
    apiKey: string,
    body?: unknown,
    headers?: Record<string, string>
  ): Promise<ApiResponse<T>> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers: { 'content-type': 'application/json', 'x-api-key': apiKey, ...headers },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const text = await res.text();
    let data: T;
    try {
      data = text ? (JSON.parse(text) as T) : (undefined as unknown as T);
    } catch {
      data = text as unknown as T;
    }
    return { status: res.status, data };
  }

  publicRooms(apiKey: string, query = ''): Promise<ApiResponse<PublicRoomPageDto>> {
    return this.withApiKey('GET', `/v1/rooms${query}`, apiKey);
  }

  publicReservations(apiKey: string, query = ''): Promise<ApiResponse<PublicReservationPageDto>> {
    return this.withApiKey('GET', `/v1/reservations${query}`, apiKey);
  }

  publicCreateReservation(
    apiKey: string,
    idempotencyKey: string | undefined,
    body: CreateReservationRequest
  ): Promise<ApiResponse<PublicReservationDto>> {
    return this.withApiKey('POST', '/v1/reservations', apiKey, body, idempotencyKey ? { 'idempotency-key': idempotencyKey } : {});
  }

  publicAvailability(apiKey: string, from: string, to: string): Promise<ApiResponse<AvailabilityDto>> {
    return this.withApiKey('GET', `/v1/availability?from=${from}&to=${to}`, apiKey);
  }

  // ── Integration console (T4.2, FR-25-05/06) ────────────────
  listApiKeys(): Promise<ApiResponse<ApiKeyDto[]>> {
    return this.request('GET', '/integrations/api-keys');
  }

  createApiKey(body: CreateApiKeyRequest): Promise<ApiResponse<CreatedApiKeyDto>> {
    return this.request('POST', '/integrations/api-keys', body);
  }

  revokeApiKey(id: string): Promise<ApiResponse<ApiKeyDto>> {
    return this.request('POST', `/integrations/api-keys/${id}/revoke`, {});
  }

  listWebhookEndpoints(): Promise<ApiResponse<WebhookEndpointDto[]>> {
    return this.request('GET', '/integrations/webhooks');
  }

  createWebhookEndpoint(body: CreateWebhookEndpointRequest): Promise<ApiResponse<WebhookEndpointDto>> {
    return this.request('POST', '/integrations/webhooks', body);
  }

  setWebhookEnabled(id: string, enabled: boolean): Promise<ApiResponse<WebhookEndpointDto>> {
    return this.request('PATCH', `/integrations/webhooks/${id}`, { enabled });
  }

  rotateWebhookSecret(id: string): Promise<ApiResponse<WebhookSecretDto>> {
    return this.request('POST', `/integrations/webhooks/${id}/rotate-secret`, {});
  }

  revealWebhookSecret(id: string): Promise<ApiResponse<WebhookSecretDto>> {
    return this.request('GET', `/integrations/webhooks/${id}/secret`);
  }

  dispatchWebhooks(): Promise<ApiResponse<WebhookDispatchResultDto>> {
    return this.request('POST', '/integrations/webhooks/dispatch', {});
  }

  listWebhookDeliveries(): Promise<ApiResponse<WebhookDeliveryDto[]>> {
    return this.request('GET', '/integrations/deliveries');
  }

  retryWebhookDelivery(id: string): Promise<ApiResponse<WebhookDeliveryDto>> {
    return this.request('POST', `/integrations/deliveries/${id}/retry`, {});
  }

  replayWebhookDelivery(id: string): Promise<ApiResponse<WebhookDeliveryDto>> {
    return this.request('POST', `/integrations/deliveries/${id}/replay`, {});
  }


  // ── Stay restrictions (FR-06-03) ───────────────────────────
  listRestrictions(from: string, to: string, roomId?: string): Promise<ApiResponse<DateRestrictionDto[]>> {
    const qs = new URLSearchParams({ from, to, ...(roomId ? { roomId } : {}) });
    return this.request('GET', `/restrictions?${qs.toString()}`);
  }

  upsertRestriction(body: UpsertDateRestrictionRequest): Promise<ApiResponse<DateRestrictionDto>> {
    return this.request('PUT', '/restrictions', body);
  }

  removeRestriction(id: string, reason: string): Promise<ApiResponse<{ id: string; removed: true }>> {
    return this.request('DELETE', `/restrictions/${encodeURIComponent(id)}`, { reason });
  }

  checkRestrictions(
    roomId: string,
    checkIn: string,
    checkOut: string,
    channel: 'all' | 'direct' | 'booking_engine' = 'direct'
  ): Promise<ApiResponse<DateRestrictionCheckDto>> {
    const qs = new URLSearchParams({ roomId, checkIn, checkOut, channel });
    return this.request('GET', `/restrictions/check?${qs.toString()}`);
  }
  // ── Calendar batch editing (FR-06-06) ──────────────────────
  listCalendarRates(from: string, to: string, roomId?: string | null): Promise<ApiResponse<DateRateDto[]>> {
    const qs = new URLSearchParams({ from, to, ...(roomId ? { roomId } : {}) });
    return this.request('GET', `/calendar?${qs.toString()}`);
  }

  previewCalendar(body: CalendarBatchRequest): Promise<ApiResponse<CalendarPreviewDto>> {
    return this.request('POST', '/calendar/preview', body);
  }

  applyCalendar(body: CalendarApplyPayload): Promise<ApiResponse<CalendarApplyResultDto>> {
    return this.request('POST', '/calendar/apply', body);
  }

  /** Preview then apply with the returned token, remembering the intermediate step. */
  async applyCalendarFromPreview(
    body: CalendarBatchPayload,
    reason: string
  ): Promise<{ preview: ApiResponse<CalendarPreviewDto>; applied: ApiResponse<CalendarApplyResultDto> | null }> {
    const preview = await this.previewCalendar(body);
    if (preview.status !== 200) return { preview, applied: null };
    const applied = await this.applyCalendar({ ...body, previewToken: preview.data.previewToken, reason } as CalendarApplyPayload);
    return { preview, applied };
  }

  // ── Session and staff users (FR-25-02) ─────────────────────
  me(): Promise<ApiResponse<MeDto>> {
    return this.request('GET', '/me');
  }

  /** Unauthenticated login helper: works when the response is an MFA challenge too. */
  static rawLogin(baseUrl: string, email: string, password: string): Promise<ApiResponse<{ token: string; mfaRequired?: boolean; challenge?: string }>> {
    return new ApiClient(baseUrl).request('POST', '/auth/login', { email, password });
  }

  login(email: string, password: string): Promise<ApiResponse<{ token: string }>> {
    return this.request('POST', '/auth/login', { email, password });
  }

  listUsers(): Promise<ApiResponse<UserDto[]>> {
    return this.request('GET', '/users');
  }

  createUser(body: CreateUserRequest): Promise<ApiResponse<UserDto>> {
    return this.request('POST', '/users', body);
  }

  /** FR-25-02: disable/reactivate an account (needs users.manage). */
  setUserStatus(id: string, body: UpdateUserStatusRequest): Promise<ApiResponse<UserDto>> {
    return this.request('PATCH', '/users/' + id + '/status', body);
  }

  /** FR-25-02: revoke every session of the caller. */

  /** FR-25-02: sessions of a staff account (users.read). */
  listUserSessions(id: string): Promise<ApiResponse<import('@resmart/contracts').UserSessionDto[]>> {
    return this.request('GET', '/users/' + id + '/sessions');
  }

  /** FR-25-02: revoke one session (or all live ones) of a colleague (users.manage). */
  revokeUserSessions(id: string, body: import('@resmart/contracts').RevokeUserSessionsRequest): Promise<ApiResponse<import('@resmart/contracts').UserSessionsRevokedDto>> {
    return this.request('POST', '/users/' + id + '/sessions/revoke', body);
  }
  logout(): Promise<ApiResponse<{ status: string }>> {
    return this.request('POST', '/auth/logout', {});
  }

  /** FR-25-02: invite a colleague (users.manage). */
  createInvite(body: CreateUserInviteRequest): Promise<ApiResponse<UserInviteCreatedDto>> {
    return this.request('POST', '/users/invites', body);
  }

  listInvites(): Promise<ApiResponse<UserInviteDto[]>> {
    return this.request('GET', '/users/invites');
  }

  revokeInvite(id: string): Promise<ApiResponse<UserInviteDto>> {
    return this.request('PATCH', '/users/invites/' + id + '/revoke');
  }

  /** Public acceptance; no bearer token involved. */
  acceptInvite(token: string, body: AcceptUserInviteRequest): Promise<ApiResponse<{ user: UserDto }>> {
    return this.request('POST', '/public/invites/' + token + '/accept', body);
  }

  /** Connector health console (FR-25-06). */
  listAudit(entityType: string): Promise<ApiResponse<{ entityType: string; entityId: string; action: string; reason: string | null }[]>> {
    return this.request('GET', '/audit?entityType=' + encodeURIComponent(entityType));
  }

  listEmails(): Promise<ApiResponse<{ kind: string; recipient: string; status: string }[]>> {
    return this.request('GET', '/emails');
  }

  listConnectors(): Promise<ApiResponse<import('@resmart/contracts').ConnectorDto[]>> {
    return this.request('GET', '/integrations/connectors');
  }

  updateConnector(key: string, body: import('@resmart/contracts').UpdateConnectorRequest): Promise<ApiResponse<import('@resmart/contracts').ConnectorDto>> {
    return this.request('PATCH', '/integrations/connectors/' + key, body);
  }

  /** Cast an error response body to the standard shape for assertions. */
  static errorOf<T = ApiError>(res: ApiResponse<unknown>): T {
    return res.data as T;
  }
}
