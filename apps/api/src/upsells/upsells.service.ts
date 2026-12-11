import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, desc, eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import { TENANT_DB, TenantDb } from '../db/tenant-db';
import { DomainError } from '@resmart/domain';
import type { CreateUpsellOfferRequest, UpsellOfferDto, UpsellSaleDto } from '@resmart/contracts';
import { AuditService } from '../audit/audit.service';

function toOfferDto(row: schema.UpsellOfferRow): UpsellOfferDto {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    price: { amount: row.priceMinor, currency: row.currency },
    active: row.active
  };
}

/**
 * Upselling (T3.6, FR-15): an offer is sold once per stay, its price is copied into
 * the folio movement (immutable), and the sale row links offer → movement so the
 * charge can always be traced back to what was actually sold.
 */
@Injectable()
export class UpsellsService {
  constructor(
    @Inject(TENANT_DB) private readonly tenantDb: TenantDb,
    private readonly audit: AuditService
  ) {}

  async list(tenantId: string, onlyActive = false): Promise<UpsellOfferDto[]> {
    return this.tenantDb.withTenant(tenantId, async (db) => {
      const rows = await db
        .select()
        .from(schema.upsellOffers)
        .where(onlyActive ? eq(schema.upsellOffers.active, true) : undefined)
        .orderBy(desc(schema.upsellOffers.createdAt));
      return rows.map(toOfferDto);
    });
  }

  async createOffer(tenantId: string, actorId: string | undefined, body: CreateUpsellOfferRequest): Promise<UpsellOfferDto> {
    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      const [duplicate] = await db
        .select({ id: schema.upsellOffers.id })
        .from(schema.upsellOffers)
        .where(and(eq(schema.upsellOffers.tenantId, tenantId), eq(schema.upsellOffers.name, body.name.trim())));
      if (duplicate) throw new ConflictException({ code: 'OFFER_EXISTS', message: `offer ${body.name} already exists` });

      const [row] = await db
        .insert(schema.upsellOffers)
        .values({
          tenantId,
          name: body.name.trim(),
          description: body.description ?? null,
          priceMinor: body.price.amount,
          currency: body.price.currency
        })
        .returning();

      await this.audit.log(db, tenantId, {
        entityType: 'rate_plan',
        entityId: row!.id,
        action: 'upsell.offer_created',
        reason: `${row!.name} ${row!.priceMinor} ${row!.currency}`,
        actorId
      });
      return toOfferDto(row!);
    });
  }

  async deactivate(tenantId: string, actorId: string | undefined, id: string): Promise<UpsellOfferDto> {
    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      const [row] = await db.select().from(schema.upsellOffers).where(eq(schema.upsellOffers.id, id));
      if (!row) throw new NotFoundException({ code: 'NOT_FOUND', message: `offer ${id} not found` });
      const [updated] = await db
        .update(schema.upsellOffers)
        .set({ active: false, deactivatedAt: new Date() })
        .where(eq(schema.upsellOffers.id, id))
        .returning();

      await this.audit.log(db, tenantId, {
        entityType: 'rate_plan',
        entityId: id,
        action: 'upsell.offer_deactivated',
        reason: row.name,
        actorId
      });
      return toOfferDto(updated!);
    });
  }

  async sell(tenantId: string, actorId: string | undefined, stayId: string, offerId: string): Promise<UpsellSaleDto> {
    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      const [offer] = await db.select().from(schema.upsellOffers).where(eq(schema.upsellOffers.id, offerId));
      if (!offer) throw new NotFoundException({ code: 'NOT_FOUND', message: `offer ${offerId} not found` });
      if (!offer.active) throw new DomainError('offer is deactivated and cannot be sold', 'OFFER_INACTIVE');

      const [stay] = await db.select().from(schema.stays).where(eq(schema.stays.id, stayId)).for('update');
      if (!stay) throw new NotFoundException({ code: 'NOT_FOUND', message: `stay ${stayId} not found` });
      if (stay.state !== 'in_house') throw new DomainError('upsell can only be sold to an in-house stay', 'STAY_NOT_IN_HOUSE');

      const [folio] = await db.select().from(schema.folios).where(eq(schema.folios.stayId, stayId)).for('update');
      if (!folio) throw new DomainError('open the folio before selling an upsell', 'FOLIO_REQUIRED');
      if (folio.status !== 'open') throw new DomainError('folio is closed; reopen or post to a new folio', 'FOLIO_CLOSED');
      if (folio.currency !== offer.currency) throw new DomainError('offer currency differs from the folio currency', 'CURRENCY_MISMATCH');

      const [alreadySold] = await db
        .select({ id: schema.upsellSales.id })
        .from(schema.upsellSales)
        .where(and(eq(schema.upsellSales.stayId, stayId), eq(schema.upsellSales.offerId, offerId)));
      if (alreadySold) throw new ConflictException({ code: 'OFFER_ALREADY_SOLD', message: `${offer.name} was already sold on this stay` });

      const [movement] = await db
        .insert(schema.folioMovements)
        .values({
          tenantId,
          folioId: folio.id,
          movementType: 'charge',
          source: 'upsell',
          description: `Upsell: ${offer.name}`,
          amountMinor: offer.priceMinor,
          currency: offer.currency,
          createdBy: actorId ?? null
        })
        .returning();

      const [sale] = await db
        .insert(schema.upsellSales)
        .values({
          tenantId,
          stayId,
          offerId,
          folioMovementId: movement!.id,
          priceMinor: offer.priceMinor,
          currency: offer.currency,
          soldBy: actorId ?? null
        })
        .returning();

      await this.audit.log(db, tenantId, {
        entityType: 'folio',
        entityId: folio.id,
        action: 'upsell.sold',
        reason: `${offer.name} ${offer.priceMinor} ${offer.currency}`,
        actorId
      });

      return {
        id: sale!.id,
        stayId,
        offerId,
        movementId: movement!.id,
        price: { amount: offer.priceMinor, currency: offer.currency },
        soldAt: sale!.soldAt.toISOString()
      };
    });
  }
}
