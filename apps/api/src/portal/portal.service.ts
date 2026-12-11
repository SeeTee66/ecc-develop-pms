import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, desc, eq, inArray } from 'drizzle-orm';
import * as schema from '../db/schema';
import { TENANT_DB, TenantDb } from '../db/tenant-db';
import type {
  CreatePortalRequest,
  GuestRequestDto,
  PortalPreferencesRequest,
  ResolveGuestRequestRequest,
  StayPortalDto
} from '@resmart/contracts';
import { DomainError } from '@resmart/domain';
import { AuditService } from '../audit/audit.service';
import { EmailsService } from '../emails/emails.service';

function toRequestDto(row: schema.GuestRequestRow): GuestRequestDto {
  return {
    id: row.id,
    kind: row.kind,
    note: row.note,
    status: row.status,
    createdAt: row.createdAt.toISOString()
  };
}

/**
 * Guest portal (T3.3, FR-13). The token on the reservation is the only credential:
 * the guest can declare an arrival time and raise pre-stay requests, nothing else.
 * No documents, no payments, no identity data beyond what the booking holds.
 */
@Injectable()
export class PortalService {
  constructor(
    @Inject(TENANT_DB) private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly emails: EmailsService
  ) {}

  async stay(token: string): Promise<StayPortalDto> {
    const reservation = await this.reservationForToken(token);
    // The app role cannot read `tenants`: the property name comes from the admin pool.
    const hotelName = await this.tenantDb.withAdmin(async (db) => {
      const [row] = await db
        .select({ name: schema.tenants.name })
        .from(schema.tenants)
        .where(eq(schema.tenants.id, reservation.tenantId));
      return row?.name ?? 'Struttura';
    });

    return this.tenantDb.withTenant(reservation.tenantId, async (db) => {
      const [row] = await db
        .select({ reservation: schema.reservations, roomName: schema.rooms.name })
        .from(schema.reservations)
        .innerJoin(schema.rooms, eq(schema.rooms.id, schema.reservations.roomId))
        .where(eq(schema.reservations.id, reservation.id));

      if (!row) throw new NotFoundException({ code: 'NOT_FOUND', message: 'reservation not found' });

      const requests = await db
        .select()
        .from(schema.guestRequests)
        .where(eq(schema.guestRequests.reservationId, reservation.id))
        .orderBy(desc(schema.guestRequests.createdAt));

      return {
        hotelName,
        guestName: row.reservation.guestName.split(' ')[0] ?? row.reservation.guestName,
        roomName: row.roomName,
        checkIn: row.reservation.checkIn,
        checkOut: row.reservation.checkOut,
        state: row.reservation.state,
        arrivalTime: row.reservation.arrivalTime ?? null,
        notes: row.reservation.guestNotes ?? null,
        requests: requests.map(toRequestDto),
        messages: (await this.emails.forReservation(reservation.tenantId, reservation.id)).map((m) => ({
          subject: m.subject,
          body: m.body,
          createdAt: m.createdAt
        }))
      };
    });
  }

  async setPreferences(token: string, body: PortalPreferencesRequest): Promise<StayPortalDto> {
    const reservation = await this.reservationForToken(token);
    await this.tenantDb.withTenantTx(reservation.tenantId, async (db) => {
      const [row] = await db.select().from(schema.reservations).where(eq(schema.reservations.id, reservation.id)).for('update');
      if (!row) throw new NotFoundException({ code: 'NOT_FOUND', message: 'reservation not found' });
      if (!['provisional', 'confirmed'].includes(row.state)) {
        throw new DomainError('preferences can only change before arrival', 'STAY_CLOSED');
      }
      await db
        .update(schema.reservations)
        .set({ arrivalTime: body.arrivalTime, guestNotes: body.notes ?? row.guestNotes })
        .where(eq(schema.reservations.id, reservation.id));
    });
    return this.stay(token);
  }

  async addRequest(token: string, body: CreatePortalRequest): Promise<GuestRequestDto> {
    const reservation = await this.reservationForToken(token);
    return this.tenantDb.withTenantTx(reservation.tenantId, async (db) => {
      const [row] = await db
        .insert(schema.guestRequests)
        .values({ tenantId: reservation.tenantId, reservationId: reservation.id, kind: body.kind, note: body.note ?? null })
        .returning();
      return toRequestDto(row!);
    });
  }

  async listOpen(tenantId: string): Promise<(GuestRequestDto & { reservationId: string })[]> {
    return this.tenantDb.withTenant(tenantId, async (db) => {
      const rows = await db
        .select()
        .from(schema.guestRequests)
        .where(inArray(schema.guestRequests.status, ['open']))
        .orderBy(desc(schema.guestRequests.createdAt));
      return rows.map((row) => ({ ...toRequestDto(row), reservationId: row.reservationId }));
    });
  }

  async resolve(tenantId: string, actorId: string | undefined, id: string, body: ResolveGuestRequestRequest): Promise<GuestRequestDto> {
    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      const [existing] = await db.select().from(schema.guestRequests).where(eq(schema.guestRequests.id, id));
      if (!existing) throw new NotFoundException({ code: 'NOT_FOUND', message: `request ${id} not found` });
      if (existing.status !== 'open') throw new DomainError('request was already handled', 'REQUEST_CLOSED');

      const [row] = await db
        .update(schema.guestRequests)
        .set({ status: body.status, resolvedAt: new Date() })
        .where(eq(schema.guestRequests.id, id))
        .returning();

      await this.audit.log(db, tenantId, {
        entityType: 'reservation',
        entityId: existing.reservationId,
        action: `guest_request.${body.status}`,
        reason: existing.kind,
        actorId
      });
      return toRequestDto(row!);
    });
  }

  /** Token → reservation. Guessing is not part of the contract: unknown token is a 404. */
  private async reservationForToken(token: string): Promise<{ id: string; tenantId: string }> {
    const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!UUID.test(token)) throw new NotFoundException({ code: 'NOT_FOUND', message: 'stay not found' });
    return this.tenantDb.withAdmin(async (db) => {
      const [row] = await db
        .select({ id: schema.reservations.id, tenantId: schema.reservations.tenantId })
        .from(schema.reservations)
        .where(and(eq(schema.reservations.portalToken, token)));
      if (!row) throw new NotFoundException({ code: 'NOT_FOUND', message: 'stay not found' });
      return row;
    });
  }
}
