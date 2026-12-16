import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '../db/schema';
import { TENANT_DB, TenantDb } from '../db/tenant-db';
import { DomainError, ValidationError } from '../common/errors';
import { AvailabilityService } from '../availability/availability.service';
import { ReservationService } from '../reservation/reservation.service';
import { channelCancelRequest, channelReservationRequest } from '@resmart/contracts';
import type {
  AvailabilityDto,
  ChannelCancelRequest,
  ChannelReservationRequest,
  ChannelReservationResponse,
  CreateReservationRequest,
  PublicReservationDto,
  PublicReservationPageDto,
  PublicRoomDto,
  PublicRoomPageDto,
  ReservationDto
} from '@resmart/contracts';

type Db = NodePgDatabase<typeof schema>;

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function toChannelReservation(row: schema.ReservationRow): ChannelReservationResponse['reservation'] {
  return {
    id: row.id,
    state: row.state,
    roomId: row.roomId,
    checkIn: row.checkIn,
    checkOut: row.checkOut,
    guestName: row.guestName,
    total: row.totalMinor !== null && row.currency ? { amount: row.totalMinor, currency: row.currency } : null,
    source: row.source,
    externalRef: row.externalRef
  };
}

function toPublicReservation(row: ReservationDto): PublicReservationDto {
  return {
    id: row.id,
    roomId: row.roomId,
    guestName: row.guestName,
    checkIn: row.checkIn,
    checkOut: row.checkOut,
    state: row.state,
    price: row.price ? { amount: row.price.total.amount, currency: row.price.total.currency } : null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt
  };
}

function stableHash(body: unknown): string {
  const canonical = JSON.stringify(body, Object.keys(body as Record<string, unknown>).sort());
  return createHash('sha256').update(canonical).digest('hex');
}

/**
 * Public read API + idempotent reservation creation (FR-25-04).
 * Reads use the same tenant-scoped connection as the staff app, so RLS — not
 * the controller — is the isolation boundary. Writes require an explicit
 * `Idempotency-Key`: a retried request returns the stored response, and a
 * different payload under the same key is a conflict rather than a second sale.
 */
@Injectable()
export class PublicApiService {
  constructor(
    @Inject(TENANT_DB) private readonly tenantDb: TenantDb,
    private readonly reservations: ReservationService,
    private readonly availability: AvailabilityService
  ) {}

  async listRooms(tenantId: string, page: number, limit: number): Promise<PublicRoomPageDto> {
    const size = clamp(limit, 1, 100);
    const current = Math.max(page, 1);
    return this.tenantDb.withTenant(tenantId, async (db: Db) => {
      const [countRow] = await db.select({ total: sql<number>`count(*)::int` }).from(schema.rooms);
      const rows = await db
        .select()
        .from(schema.rooms)
        .orderBy(asc(schema.rooms.name), asc(schema.rooms.id))
        .limit(size)
        .offset((current - 1) * size);
      const total = countRow?.total ?? 0;
      const data: PublicRoomDto[] = rows.map((room) => ({
        id: room.id,
        name: room.name,
        baseRate: { amount: room.baseRateMinor, currency: room.baseRateCurrency },
        technicalState: room.technicalState
      }));
      return { data, page: current, limit: size, total, hasMore: current * size < total };
    });
  }

  async listReservations(tenantId: string, page: number, limit: number): Promise<PublicReservationPageDto> {
    const size = clamp(limit, 1, 100);
    const current = Math.max(page, 1);
    return this.tenantDb.withTenant(tenantId, async (db: Db) => {
      const [countRow] = await db.select({ total: sql<number>`count(*)::int` }).from(schema.reservations);
      const rows = await db
        .select()
        .from(schema.reservations)
        .orderBy(desc(schema.reservations.createdAt), desc(schema.reservations.id))
        .limit(size)
        .offset((current - 1) * size);
      const total = countRow?.total ?? 0;
      const data = rows.map((row) =>
        toPublicReservation({
          id: row.id,
          roomId: row.roomId,
          roomName: '',
          guestName: row.guestName,
          guestId: row.guestId ?? null,
          portalToken: null,
          checkIn: row.checkIn,
          checkOut: row.checkOut,
          state: row.state,
          price:
            row.totalMinor !== null && row.currency
              ? { total: { amount: row.totalMinor, currency: row.currency }, pricedAt: (row.pricedAt ?? row.createdAt).toISOString() }
              : null,
          payment: null,
          cancellation: null,
          createdAt: row.createdAt.toISOString(),
          updatedAt: row.updatedAt.toISOString()
        })
      );
      return { data, page: current, limit: size, total, hasMore: current * size < total };
    });
  }

  availabilityQuery(tenantId: string, q: { from: string; to: string; roomId?: string }): Promise<AvailabilityDto> {
    return this.availability.query(tenantId, q);
  }

  /**
   * Create a provisional reservation through the public API.
   * Idempotency is enforced with `api_idempotency`: the first request inserts a
   * placeholder row (unique per tenant/key); the winner performs the sale and
   * stores the response. Losers see the stored response or a conflict.
   */
  /**
   * Inbound channel booking (T2.2c). `(source, externalRef)` is the natural key:
   * a replayed post returns the existing booking with `created: false`, an attempt
   * to change dates under the same reference is refused (the partner must cancel
   * and rebook), and a booking cancelled upstream can be cancelled here by
   * reference without knowing our internal id.
   */
  async upsertChannelReservation(tenantId: string, body: ChannelReservationRequest): Promise<ChannelReservationResponse> {
    const parsed = channelReservationRequest.parse(body);
    const existing = await this.tenantDb.withTenant(tenantId, async (db) =>
      db
        .select()
        .from(schema.reservations)
        .where(and(eq(schema.reservations.source, parsed.source), eq(schema.reservations.externalRef, parsed.externalRef)))
        .limit(1)
    );
    const current = existing[0];
    if (current) {
      if (current.state === 'cancelled') throw new DomainError('CHANNEL_RESERVATION_CANCELLED', 'the channel booking was cancelled');
      if (current.checkIn !== parsed.checkIn || current.checkOut !== parsed.checkOut || current.roomId !== parsed.roomId) {
        throw new DomainError('CHANNEL_RESERVATION_IMMUTABLE', 'dates or room differ for an existing channel reference; cancel and rebook');
      }
      return { created: false, reservation: toChannelReservation(current) };
    }

    const created = await this.reservations.create(tenantId, undefined, parsed);
    const stored = await this.tenantDb.withTenantTx(tenantId, async (db) => {
      const [row] = await db
        .update(schema.reservations)
        .set({ source: parsed.source, externalRef: parsed.externalRef })
        .where(eq(schema.reservations.id, created.id))
        .returning();
      return row!;
    });
    return { created: true, reservation: toChannelReservation(stored) };
  }

  async cancelChannelReservation(tenantId: string, body: ChannelCancelRequest): Promise<ChannelReservationResponse> {
    const parsed = channelCancelRequest.parse(body);
    const rows = await this.tenantDb.withTenant(tenantId, async (db) =>
      db
        .select()
        .from(schema.reservations)
        .where(and(eq(schema.reservations.source, parsed.source), eq(schema.reservations.externalRef, parsed.externalRef)))
        .limit(1)
    );
    const current = rows[0];
    if (!current) throw new NotFoundException({ code: 'NOT_FOUND', message: 'unknown channel reference' });
    if (current.state === 'cancelled') return { created: false, reservation: toChannelReservation(current) };

    const updated = await this.reservations.transition(tenantId, undefined, current.id, { to: 'cancelled', reason: parsed.reason });
    return {
      created: false,
      reservation: {
        id: updated.id,
        state: updated.state,
        roomId: updated.roomId,
        checkIn: updated.checkIn,
        checkOut: updated.checkOut,
        guestName: updated.guestName,
        total: updated.price?.total ?? null,
        source: current.source,
        externalRef: current.externalRef
      }
    };
  }

  async createReservation(
    tenantId: string,
    idempotencyKey: string | undefined,
    body: CreateReservationRequest
  ): Promise<PublicReservationDto> {
    const key = (idempotencyKey ?? '').trim();
    if (key.length < 8 || key.length > 200) {
      throw new ValidationError('Idempotency-Key header is required and must be 8-200 characters');
    }
    const requestHash = stableHash(body);

    const existing = await this.tenantDb.withTenant(tenantId, (db) =>
      db
        .select()
        .from(schema.apiIdempotency)
        .where(and(eq(schema.apiIdempotency.tenantId, tenantId), eq(schema.apiIdempotency.key, key)))
        .limit(1)
    );
    const replay = existing[0];
    if (replay) {
      if (replay.requestHash !== requestHash) {
        throw new DomainError('IDEMPOTENCY_CONFLICT', 'the same Idempotency-Key was used with a different payload');
      }
      if (!replay.response) throw new DomainError('IDEMPOTENCY_IN_PROGRESS', 'the original request is still being processed');
      return replay.response as PublicReservationDto;
    }

    const claimed = await this.tenantDb.withTenant(tenantId, (db) =>
      db
        .insert(schema.apiIdempotency)
        .values({ tenantId, key, requestHash })
        .onConflictDoNothing()
        .returning({ key: schema.apiIdempotency.key })
    );
    if (claimed.length === 0) {
      throw new DomainError('IDEMPOTENCY_IN_PROGRESS', 'a request with this Idempotency-Key is already in progress');
    }

    try {
      const created = await this.reservations.create(tenantId, undefined, body);
      const publicReservation = toPublicReservation(created);
      await this.tenantDb.withTenant(tenantId, (db) =>
        db
          .update(schema.apiIdempotency)
          .set({ responseStatus: 201, response: publicReservation as never })
          .where(and(eq(schema.apiIdempotency.tenantId, tenantId), eq(schema.apiIdempotency.key, key)))
      );
      return publicReservation;
    } catch (error) {
      await this.tenantDb
        .withTenant(tenantId, (db) =>
          db
            .delete(schema.apiIdempotency)
            .where(and(eq(schema.apiIdempotency.tenantId, tenantId), eq(schema.apiIdempotency.key, key)))
        )
        .catch(() => undefined);
      throw error;
    }
  }
}
