import { z } from 'zod';
import type { CreateReservationRequest, ReservationDto, RoomDto, StayDto } from '@resmart/contracts';

/**
 * Shared API client for integration tests.
 * Base URL is injected (tests run against a live server started by the suite).
 */
export class ApiClient {
  constructor(private readonly baseUrl: string, private readonly token?: string) {}

  private async request<T>(method: string, path: string, body?: unknown): Promise<{ status: number; data: T }> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(this.token ? { authorization: `Bearer ${this.token}` } : {})
      },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const text = await res.text();
    const data = (text ? JSON.parse(text) : undefined) as T;
    return { status: res.status, data };
  }

  // tenant bootstrap (T0 dev mode)
  createTenant(body: { name: string; timezone: string; currency?: string }) {
    return this.request<{ tenantId: string }>('POST', '/tenants', body);
  }

  // rooms
  createRoom(body: { name: string; baseRate: { amount: number; currency: string }; cleaningState?: 'dirty' | 'in_cleaning' | 'clean' | 'inspected'; technicalState?: 'available' | 'out_of_service' | 'out_of_inventory' }) {
    return this.request<RoomDto>('POST', '/rooms', body);
  }

  listRooms() {
    return this.request<RoomDto[]>('GET', '/rooms');
  }

  updateRoomCleaning(id: string, to: 'dirty' | 'in_cleaning' | 'clean' | 'inspected', reason?: string) {
    return this.request<RoomDto>('PATCH', `/rooms/${id}/cleaning`, { to, reason });
  }

  updateRoomTechnical(id: string, to: 'available' | 'out_of_service' | 'out_of_inventory', reason?: string) {
    return this.request<RoomDto>('PATCH', `/rooms/${id}/technical`, { to, reason });
  }

  // reservations
  createReservation(body: CreateReservationRequest) {
    return this.request<ReservationDto>('POST', '/reservations', body);
  }

  getReservation(id: string) {
    return this.request<ReservationDto>('GET', `/reservations/${id}`);
  }

  updateReservationState(id: string, to: 'provisional' | 'confirmed' | 'cancelled' | 'no_show' | 'completed', reason?: string) {
    return this.request<ReservationDto>('PATCH', `/reservations/${id}/state`, { to, reason });
  }

  // stays
  getStay(reservationId: string) {
    return this.request<StayDto>('GET', `/reservations/${reservationId}/stay`);
  }

  updateStayState(reservationId: string, to: 'awaiting' | 'in_house' | 'finished', reason?: string) {
    return this.request<StayDto>('PATCH', `/reservations/${reservationId}/stay/state`, { to, reason });
  }

  // availability (spec §3.2)
  getAvailability(from: string, to: string) {
    return this.request<{ from: string; to: string; rooms: Array<{ roomId: string; name: string; sellable: boolean }> }>('GET', `/availability?from=${from}&to=${to}`);
  }
}

/** Deterministic test dates: a fixed "today" so suites are reproducible. */
export const TEST_TODAY = '2026-12-05'; // Saturday
export const TEST_TOMORROW = '2026-12-06';
export const TEST_TZ = 'Europe/Rome';

/** A valid provisional reservation request for the given room, one night from today. */
export function sampleReservation(roomId: string): CreateReservationRequest {
  return {
    roomId,
    checkIn: TEST_TODAY,
    checkOut: TEST_TOMORROW,
    guestName: 'Mario Testa'
  };
}

/** Parse a JSON error body into { code, message } for assertions. */
export function parseError(data: unknown): { code: string; message: string } {
  const parsed = z.object({ code: z.string(), message: z.string() }).safeParse(data);
  if (!parsed.success) throw new Error(`expected error envelope, got: ${JSON.stringify(data)}`);
  return parsed.data;
}
