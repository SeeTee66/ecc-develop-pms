import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import type { FolioMovementRow, FolioRow } from '../db/schema';
import { TENANT_DB, TenantDb } from '../db/tenant-db';
import { DomainError } from '@resmart/domain';
import type { AddFolioMovementRequest, CloseFolioRequest, FolioDto, FolioMovementDto } from '@resmart/contracts';
import { AuditService } from '../audit/audit.service';

type Db = Parameters<TenantDb['withTenant']>[1] extends (db: infer D) => unknown ? D : never;

function toMovementDto(row: FolioMovementRow): FolioMovementDto {
  return {
    id: row.id,
    type: row.movementType,
    source: row.source,
    description: row.description,
    amount: { amount: row.amountMinor, currency: row.currency },
    stayDate: row.stayDate,
    businessDate: row.businessDate,
    createdAt: row.createdAt.toISOString()
  };
}

/**
 * Folio and cashiering (T1.4, FR-05). Room nights are posted once from the
 * price snapshot, so the ledger total always matches what was sold; manual
 * charges and payments append; a folio closes only at balance zero.
 */
@Injectable()
export class FolioService {
  constructor(
    @Inject(TENANT_DB) private readonly tenantDb: TenantDb,
    private readonly audit: AuditService
  ) {}

  private async build(db: Db, folio: FolioRow): Promise<FolioDto> {
    const movements = await db
      .select()
      .from(schema.folioMovements)
      .where(eq(schema.folioMovements.folioId, folio.id))
      .orderBy(schema.folioMovements.createdAt);

    const charges = movements.filter((m) => m.movementType === 'charge').reduce((sum, m) => sum + m.amountMinor, 0);
    const payments = movements.filter((m) => m.movementType === 'payment').reduce((sum, m) => sum + m.amountMinor, 0);

    return {
      id: folio.id,
      stayId: folio.stayId,
      reservationId: folio.reservationId,
      status: folio.status,
      currency: folio.currency,
      openedAt: folio.openedAt.toISOString(),
      closedAt: folio.closedAt ? folio.closedAt.toISOString() : null,
      charges: { amount: charges, currency: folio.currency },
      payments: { amount: payments, currency: folio.currency },
      balance: { amount: charges - payments, currency: folio.currency },
      movements: movements.map(toMovementDto)
    };
  }

  /** Opens the folio for a stay and posts its nights once. Idempotent: reopening returns the existing folio. */
  async open(tenantId: string, actorId: string | undefined, stayId: string): Promise<FolioDto> {
    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      const [stay] = await db.select().from(schema.stays).where(eq(schema.stays.id, stayId)).for('update');
      if (!stay) throw new NotFoundException({ code: 'NOT_FOUND', message: `stay ${stayId} not found` });

      const [existing] = await db.select().from(schema.folios).where(eq(schema.folios.stayId, stayId));
      if (existing) return this.build(db, existing);

      const [reservation] = await db.select().from(schema.reservations).where(eq(schema.reservations.id, stay.reservationId));
      if (!reservation) throw new NotFoundException({ code: 'NOT_FOUND', message: `reservation ${stay.reservationId} not found` });
      if (reservation.totalMinor === null || !reservation.currency) {
        throw new DomainError('reservation has no price snapshot (T1.2); cannot open a folio', 'RESERVATION_NOT_PRICED');
      }

      const [folio] = await db
        .insert(schema.folios)
        .values({
          tenantId,
          stayId,
          reservationId: reservation.id,
          currency: reservation.currency,
          status: 'open',
          openedBy: actorId ?? null
        })
        .returning();
      if (!folio) throw new DomainError('INTERNAL', 'folio insert returned no row');

      const nights = await db
        .select()
        .from(schema.reservationRateNights)
        .where(eq(schema.reservationRateNights.reservationId, reservation.id))
        .orderBy(schema.reservationRateNights.stayDate);

      if (nights.length > 0) {
        await db.insert(schema.folioMovements).values(
          nights.map((night) => ({
            tenantId,
            folioId: folio.id,
            movementType: 'charge' as const,
            source: 'room_night' as const,
            description: `Notte ${night.stayDate}`,
            amountMinor: night.amountMinor,
            currency: night.currency,
            stayDate: night.stayDate,
            businessDate: night.stayDate,
            createdBy: actorId ?? null
          }))
        );
      }

      await this.audit.log(db, tenantId, {
        entityType: 'folio',
        entityId: folio.id,
        action: 'folio.opened',
        reason: `stay ${stayId}`,
        actorId
      });

      return this.build(db, folio);
    });
  }

  async byStay(tenantId: string, stayId: string): Promise<FolioDto> {
    return this.tenantDb.withTenant(tenantId, async (db) => {
      const [folio] = await db.select().from(schema.folios).where(eq(schema.folios.stayId, stayId));
      if (!folio) throw new NotFoundException({ code: 'NOT_FOUND', message: `no folio for stay ${stayId}` });
      return this.build(db, folio);
    });
  }

  async list(tenantId: string, status?: 'open' | 'closed'): Promise<FolioDto[]> {
    return this.tenantDb.withTenant(tenantId, async (db) => {
      const rows = await db
        .select()
        .from(schema.folios)
        .where(status ? eq(schema.folios.status, status) : undefined)
        .orderBy(schema.folios.openedAt);
      return Promise.all(rows.map((row) => this.build(db, row)));
    });
  }

  /** Manual charge or payment. Append-only: corrections are compensating entries. */
  async addMovement(tenantId: string, actorId: string | undefined, folioId: string, body: AddFolioMovementRequest): Promise<FolioDto> {
    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      const [folio] = await db.select().from(schema.folios).where(eq(schema.folios.id, folioId)).for('update');
      if (!folio) throw new NotFoundException({ code: 'NOT_FOUND', message: `folio ${folioId} not found` });
      if (folio.status !== 'open') throw new DomainError('folio is closed; reopen or post to a new folio', 'FOLIO_CLOSED');
      if (body.amount.currency !== folio.currency) {
        throw new DomainError(
          `movement currency ${body.amount.currency} does not match folio currency ${folio.currency}`,
          'CURRENCY_MISMATCH'
        );
      }

      // Movements are booked on the property business date unless explicitly back-dated.
      const businessDate = body.businessDate ?? (await this.currentBusinessDate(tenantId));

      await db.insert(schema.folioMovements).values({
        tenantId,
        folioId,
        movementType: body.type,
        source: 'manual',
        description: body.description,
        amountMinor: body.amount.amount,
        currency: folio.currency,
        stayDate: null,
        businessDate,
        createdBy: actorId ?? null
      });

      await this.audit.log(db, tenantId, {
        entityType: 'folio',
        entityId: folioId,
        action: body.type === 'payment' ? 'folio.payment' : 'folio.charge',
        reason: body.description,
        actorId
      });

      return this.build(db, folio);
    });
  }

  private async currentBusinessDate(tenantId: string): Promise<string | null> {
    const tenant = await this.tenantDb.withAdmin(async (db) => {
      const [row] = await db.select({ businessDate: schema.tenants.businessDate }).from(schema.tenants).where(eq(schema.tenants.id, tenantId));
      return row;
    });
    return tenant?.businessDate ?? null;
  }

  /** Closing requires an exactly balanced folio: no silent residuals at check-out. */
  async close(tenantId: string, actorId: string | undefined, folioId: string, body: CloseFolioRequest): Promise<FolioDto> {
    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      const [folio] = await db.select().from(schema.folios).where(eq(schema.folios.id, folioId)).for('update');
      if (!folio) throw new NotFoundException({ code: 'NOT_FOUND', message: `folio ${folioId} not found` });
      if (folio.status !== 'open') throw new DomainError('folio is already closed', 'FOLIO_CLOSED');

      const movements = await db
        .select()
        .from(schema.folioMovements)
        .where(and(eq(schema.folioMovements.folioId, folioId)));
      const balance = movements.reduce(
        (sum, m) => sum + (m.movementType === 'charge' ? m.amountMinor : -m.amountMinor),
        0
      );
      if (balance !== 0) {
        throw new DomainError(`folio is not balanced: residual ${balance} minor units`, 'FOLIO_NOT_BALANCED');
      }

      const [closed] = await db
        .update(schema.folios)
        .set({ status: 'closed', closedAt: new Date(), closedBy: actorId ?? null, closeReason: body.reason })
        .where(eq(schema.folios.id, folioId))
        .returning();
      if (!closed) throw new DomainError('INTERNAL', 'folio update returned no row');

      await this.audit.log(db, tenantId, {
        entityType: 'folio',
        entityId: folioId,
        action: 'folio.closed',
        reason: body.reason,
        actorId
      });

      return this.build(db, closed);
    });
  }
}
