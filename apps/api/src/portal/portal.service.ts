import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, desc, eq, inArray } from 'drizzle-orm';
import * as schema from '../db/schema';
import { TENANT_DB, TenantDb } from '../db/tenant-db';
import type {
  CreatePortalRequest,
  GuestRequestDto,
  PortalPreferencesRequest,
  PortalUpsellPurchaseRequest,
  ResolveGuestRequestRequest,
  StayPortalDto,
  UpsellSaleDto
} from '@resmart/contracts';
import { DomainError } from '@resmart/domain';
import { AuditService } from '../audit/audit.service';
import { EmailsService } from '../emails/emails.service';
import { UpsellsService } from '../upsells/upsells.service';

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
    private readonly emails: EmailsService,
    private readonly upsells: UpsellsService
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

      // FR-15-03: active offers are presented with their incremental price; the
      // guest can order only while the stay is in house (the sale posts a charge
      // on the open room folio, exactly like a reception sale).
      const [stay] = await db
        .select()
        .from(schema.stays)
        .where(eq(schema.stays.reservationId, reservation.id))
        .orderBy(desc(schema.stays.createdAt))
        .limit(1);
      const offers = await db
        .select()
        .from(schema.upsellOffers)
        .where(eq(schema.upsellOffers.active, true))
        .orderBy(schema.upsellOffers.name);
      const sales = stay
        ? await db
            .select({
              offerId: schema.upsellSales.offerId,
              priceMinor: schema.upsellSales.priceMinor,
              currency: schema.upsellSales.currency,
              soldAt: schema.upsellSales.soldAt,
              offerName: schema.upsellOffers.name
            })
            .from(schema.upsellSales)
            .innerJoin(schema.upsellOffers, eq(schema.upsellOffers.id, schema.upsellSales.offerId))
            .where(eq(schema.upsellSales.stayId, stay.id))
            .orderBy(desc(schema.upsellSales.soldAt))
        : [];
      const soldIds = new Set(sales.map((sale) => sale.offerId));

      return {
        hotelName,
        guestName: row.reservation.guestName.split(' ')[0] ?? row.reservation.guestName,
        roomName: row.roomName,
        checkIn: row.reservation.checkIn,
        checkOut: row.reservation.checkOut,
        state: row.reservation.state,
        arrivalTime: row.reservation.arrivalTime ?? null,
        notes: row.reservation.guestNotes ?? null,
        inHouse: stay?.state === 'in_house',
        offers: offers.map((offer) => ({
          id: offer.id,
          name: offer.name,
          description: offer.description,
          price: { amount: offer.priceMinor, currency: offer.currency },
          sold: soldIds.has(offer.id)
        })),
        purchases: sales.map((sale) => ({
          offerId: sale.offerId,
          name: sale.offerName,
          price: { amount: sale.priceMinor, currency: sale.currency },
          soldAt: sale.soldAt.toISOString()
        })),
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

  /**
   * FR-15-03/04 — the guest orders an offer from the portal. The token resolves to
   * one reservation; the offer must be active and the stay in house with an open
   * folio, so the charge always has an owner. No payment is taken here (B.2).
   */
  async purchaseUpsell(token: string, body: PortalUpsellPurchaseRequest): Promise<UpsellSaleDto> {
    const reservation = await this.reservationForToken(token);
    const stay = await this.tenantDb.withTenant(reservation.tenantId, async (db) => {
      const [row] = await db
        .select({ id: schema.stays.id, state: schema.stays.state })
        .from(schema.stays)
        .where(eq(schema.stays.reservationId, reservation.id))
        .orderBy(desc(schema.stays.createdAt))
        .limit(1);
      return row ?? null;
    });
    if (!stay || stay.state !== 'in_house') {
      throw new DomainError('offers can be ordered only during the stay', 'STAY_NOT_IN_HOUSE');
    }
    return this.upsells.sell(reservation.tenantId, undefined, stay.id, body.offerId);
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
