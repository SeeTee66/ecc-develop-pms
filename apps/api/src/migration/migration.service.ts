import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { analyzeLegacyExport } from '@resmart/domain';
import type { MigrationAppliedCountsDto, MigrationIssueDto, MigrationRunDto, ReservationState, StayState } from '@resmart/contracts';
import { AuditService } from '../audit/audit.service';
import { TENANT_DB, TenantDb } from '../db/tenant-db';
import * as schema from '../db/schema';

type Envelope = Parameters<typeof analyzeLegacyExport>[0];

function toDto(row: schema.MigrationRunRow): MigrationRunDto {
  return {
    id: row.id,
    sourceLabel: row.sourceLabel,
    format: row.format,
    payloadSha256: row.payloadSha256,
    status: row.status,
    blockingCount: row.blockingCount,
    warningCount: row.warningCount,
    summary: row.summary as MigrationRunDto['summary'],
    issues: row.issues as MigrationIssueDto[],
    reconciliation: row.reconciliation as MigrationRunDto['reconciliation'],
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
    approvedBy: row.approvedBy,
    approvedAt: row.approvedAt ? row.approvedAt.toISOString() : null,
    approvalNote: row.approvalNote,
    appliedBy: row.appliedBy,
    appliedAt: row.appliedAt ? row.appliedAt.toISOString() : null,
    applyNote: row.applyNote,
    appliedCounts: (row.appliedCounts as MigrationAppliedCountsDto | null) ?? null
  };
}

function digest(envelope: Envelope): string {
  return createHash('sha256').update(JSON.stringify(envelope)).digest('hex');
}

function norm(value: string): string {
  return value.trim().toLowerCase();
}

/**
 * Legacy migration (X.4, E2E-15) — the onboarding chain:
 * import dry run -> mapping -> reconciliation -> cutover approval -> APPLY.
 *
 * The dry run never writes inventory, guests or reservations. It answers, with
 * evidence, whether an export can be loaded at all: unresolved references,
 * missing nightly detail, nights already sold in this property, and money that
 * does not reconcile with the totals the old system declares. Only a run with
 * zero blocking issues can be approved for the cutover window (DEC-23).
 *
 * APPLY is the write half, and it is deliberately narrow: it accepts only an
 * APPROVED run and only the exact payload whose sha256 that run reconciled, so
 * the data that lands is the data that was verified. The property is reconciled
 * by name for rooms and by email for guests (the target keeps one guest per
 * email): existing rows are reused, never duplicated, and the run records how
 * many were created vs reused. Stays and opening folios are created for the
 * reservations that are still live at the cutover; `payments` remain
 * reconciliation evidence and are not replayed as fiscal receipts (non-fiscal
 * scope, DEC-06).
 *
 * Still blocked by an external input (backlog X.4c): the adapter from the real
 * legacy export to `resmart.legacy-export/1` and the rehearsal on real volumes.
 */
@Injectable()
export class MigrationService {
  constructor(
    @Inject(TENANT_DB) private readonly tenantDb: TenantDb,
    private readonly audit: AuditService
  ) {}

  async dryRun(tenantId: string, userId: string, sourceLabel: string, envelope: Envelope): Promise<MigrationRunDto> {
    // Name/currency live in tenants, which the tenant connection cannot read
    // table-wide: read that row through the admin pool first.
    const tenant = await this.tenantDb.withAdmin(async (db) => {
      const [row] = await db
        .select({ currency: schema.tenants.currency, timezone: schema.tenants.timezone })
        .from(schema.tenants)
        .where(eq(schema.tenants.id, tenantId));
      return row;
    });
    if (!tenant) throw new NotFoundException({ code: 'NOT_FOUND', message: 'property not found' });

    const saved = await this.tenantDb.withTenantTx(tenantId, async (db) => {
      const rooms = await db.select({ name: schema.rooms.name }).from(schema.rooms);
      const existing = await db
        .select({ roomName: schema.rooms.name, checkIn: schema.reservations.checkIn, checkOut: schema.reservations.checkOut })
        .from(schema.reservations)
        .innerJoin(schema.rooms, eq(schema.rooms.id, schema.reservations.roomId))
        .where(inArray(schema.reservations.state, ['provisional', 'confirmed']));

      const result = analyzeLegacyExport(envelope, {
        currency: tenant.currency,
        timezone: tenant.timezone,
        rooms,
        reservations: existing
      });

      const [run] = await db
        .insert(schema.migrationRuns)
        .values({
          tenantId,
          sourceLabel,
          format: envelope.format as 'resmart.legacy-export/1',
          payloadSha256: digest(envelope),
          status: 'dry_run',
          blockingCount: result.blockingCount,
          warningCount: result.warningCount,
          summary: result.summary,
          issues: result.issues,
          reconciliation: result.reconciliation,
          createdBy: userId
        })
        .returning();

      await this.audit.log(db, tenantId, {
        entityType: 'tenant',
        entityId: tenantId,
        action: 'migration.dry_run',
        reason: sourceLabel + ': ' + result.blockingCount + ' blocking, ' + result.warningCount + ' warnings',
        actorId: userId
      });

      return run!;
    });

    return toDto(saved);
  }

  async list(tenantId: string): Promise<MigrationRunDto[]> {
    return this.tenantDb.withTenant(tenantId, async (db) => {
      const rows = await db
        .select()
        .from(schema.migrationRuns)
        .where(eq(schema.migrationRuns.tenantId, tenantId))
        .orderBy(desc(schema.migrationRuns.createdAt))
        .limit(50);
      return rows.map(toDto);
    });
  }

  async get(tenantId: string, id: string): Promise<MigrationRunDto> {
    const row = await this.tenantDb.withTenant(tenantId, async (db) => {
      const [found] = await db
        .select()
        .from(schema.migrationRuns)
        .where(and(eq(schema.migrationRuns.tenantId, tenantId), eq(schema.migrationRuns.id, id)));
      return found;
    });
    if (!row) throw new NotFoundException({ code: 'NOT_FOUND', message: 'migration run ' + id + ' not found' });
    return toDto(row);
  }

  /** Cutover approval is a gate on evidence, never a way past a blocking difference. */
  async approve(tenantId: string, userId: string, id: string, note: string): Promise<MigrationRunDto> {
    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      const [row] = await db
        .select()
        .from(schema.migrationRuns)
        .where(and(eq(schema.migrationRuns.tenantId, tenantId), eq(schema.migrationRuns.id, id)))
        .for('update');
      if (!row) throw new NotFoundException({ code: 'NOT_FOUND', message: 'migration run ' + id + ' not found' });
      if (row.status === 'applied') throw new ConflictException({ code: 'MIGRATION_ALREADY_APPLIED', message: 'run ' + id + ' has already been applied' });
      if (row.status === 'approved') throw new ConflictException({ code: 'MIGRATION_ALREADY_APPROVED', message: 'run ' + id + ' is already approved' });
      if (row.blockingCount > 0) {
        throw new ConflictException({
          code: 'MIGRATION_BLOCKED',
          message: 'run ' + id + ' has ' + row.blockingCount + ' blocking issue(s): fix the export and run a new dry run'
        });
      }

      const [updated] = await db
        .update(schema.migrationRuns)
        .set({ status: 'approved', approvedBy: userId, approvedAt: new Date(), approvalNote: note })
        .where(eq(schema.migrationRuns.id, id))
        .returning();

      await this.audit.log(db, tenantId, {
        entityType: 'tenant',
        entityId: tenantId,
        action: 'migration.cutover_approved',
        reason: note,
        actorId: userId
      });

      return toDto(updated!);
    });
  }

  /**
   * APPLY (X.4b) — the transactional write of an approved envelope.
   *
   * Guards, in order: the run exists, it was approved, it was not applied before,
   * and the payload presented now is byte-identical (sha256) to the one the dry
   * run reconciled. The analysis is re-run against the current target, so a night
   * sold between approval and apply still blocks the import instead of overriding
   * it. Every write happens in one transaction: a partial cutover is impossible.
   */
  async apply(tenantId: string, userId: string, id: string, envelope: Envelope, note: string): Promise<MigrationRunDto> {
    const tenant = await this.tenantDb.withAdmin(async (db) => {
      const [row] = await db
        .select({ currency: schema.tenants.currency, timezone: schema.tenants.timezone })
        .from(schema.tenants)
        .where(eq(schema.tenants.id, tenantId));
      return row;
    });
    if (!tenant) throw new NotFoundException({ code: 'NOT_FOUND', message: 'property not found' });

    const saved = await this.tenantDb.withTenantTx(tenantId, async (db) => {
      const [run] = await db
        .select()
        .from(schema.migrationRuns)
        .where(and(eq(schema.migrationRuns.tenantId, tenantId), eq(schema.migrationRuns.id, id)))
        .for('update');
      if (!run) throw new NotFoundException({ code: 'NOT_FOUND', message: 'migration run ' + id + ' not found' });
      if (run.status === 'applied' || run.appliedAt) {
        throw new ConflictException({ code: 'MIGRATION_ALREADY_APPLIED', message: 'run ' + id + ' has already been applied' });
      }
      if (run.status !== 'approved') {
        throw new ConflictException({
          code: 'MIGRATION_NOT_APPROVED',
          message: 'run ' + id + ' is not approved: approve the cutover before writing the import'
        });
      }
      if (digest(envelope) !== run.payloadSha256) {
        throw new ConflictException({
          code: 'MIGRATION_PAYLOAD_MISMATCH',
          message: 'the envelope presented for apply differs from the payload the run reconciled (sha256 mismatch)'
        });
      }

      const existingRooms = await db.select({ id: schema.rooms.id, name: schema.rooms.name }).from(schema.rooms);
      const existingReservations = await db
        .select({ roomName: schema.rooms.name, checkIn: schema.reservations.checkIn, checkOut: schema.reservations.checkOut })
        .from(schema.reservations)
        .innerJoin(schema.rooms, eq(schema.rooms.id, schema.reservations.roomId))
        .where(inArray(schema.reservations.state, ['provisional', 'confirmed']));

      const analysis = analyzeLegacyExport(envelope, {
        currency: tenant.currency,
        timezone: tenant.timezone,
        rooms: existingRooms.map((room) => ({ name: room.name })),
        reservations: existingReservations
      });
      if (analysis.blockingCount > 0 || analysis.issues.some((issue) => issue.severity === 'blocking')) {
        throw new ConflictException({
          code: 'MIGRATION_BLOCKED',
          message: 'the target property changed since approval: ' + analysis.blockingCount + ' blocking issue(s), run a new dry run'
        });
      }

      // Rooms: reconciled by name (the target has no legacy code column). Reused
      // rows keep their own base rate: the import does not re-price an existing room.
      const roomByName = new Map(existingRooms.map((room) => [norm(room.name), room.id]));
      const newRooms = envelope.rooms.filter((room) => !roomByName.has(norm(room.name)));
      const roomsReused = envelope.rooms.length - newRooms.length;
      if (newRooms.length > 0) {
        const inserted = await db
          .insert(schema.rooms)
          .values(
            newRooms.map((room) => ({
              tenantId,
              name: room.name,
              baseRateMinor: room.baseRateMinor,
              baseRateCurrency: tenant.currency,
              cleaningState: 'clean' as const,
              technicalState: 'available' as const
            }))
          )
          .returning({ id: schema.rooms.id });
        inserted.forEach((row, index) => roomByName.set(norm(newRooms[index]!.name), row.id));
      }
      const roomIdByCode = new Map(envelope.rooms.map((room) => [room.code, roomByName.get(norm(room.name))!]));

      // Guests: the target keeps one guest per email (DUPLICATE_GUEST_EMAIL), so a
      // matching email reuses the existing record instead of cloning the person.
      const existingGuests = await db.select({ id: schema.guests.id, email: schema.guests.email }).from(schema.guests);
      const guestByEmail = new Map(
        existingGuests.filter((guest) => guest.email).map((guest) => [norm(guest.email!), guest.id])
      );
      const newGuests = envelope.guests.filter((guest) => !guest.email || !guestByEmail.has(norm(guest.email)));
      const guestsReused = envelope.guests.length - newGuests.length;
      if (newGuests.length > 0) {
        const inserted = await db
          .insert(schema.guests)
          .values(
            newGuests.map((guest) => ({
              tenantId,
              firstName: guest.firstName,
              lastName: guest.lastName,
              email: guest.email,
              phone: guest.phone,
              marketingConsent: guest.marketingConsent ?? false,
              // Provenance, not proof: a legacy marketing flag is recorded as
              // declared by the old system and must be re-validated before use.
              consentSource: guest.marketingConsent ? 'legacy_import' : null,
              consentAt: guest.marketingConsent ? new Date() : null
            }))
          )
          .returning({ id: schema.guests.id });
        inserted.forEach((row, index) => {
          const guest = newGuests[index]!;
          if (guest.email) guestByEmail.set(norm(guest.email), row.id);
        });
      }
      const guestIdByCode = new Map(
        envelope.guests.map((guest) => [guest.code, guest.email ? guestByEmail.get(norm(guest.email)) ?? null : null])
      );

      const reservationRows = envelope.reservations.map((reservation) => ({
        tenantId,
        roomId: roomIdByCode.get(reservation.roomCode)!,
        guestName: reservation.guestName,
        guestId: reservation.guestCode ? guestIdByCode.get(reservation.guestCode) ?? null : null,
        checkIn: reservation.checkIn,
        checkOut: reservation.checkOut,
        state: reservation.state as ReservationState,
        totalMinor: reservation.totalMinor,
        subtotalMinor: reservation.nightly.reduce((sum, night) => sum + night.amountMinor, 0),
        currency: reservation.currency ?? tenant.currency,
        pricedAt: new Date()
      }));
      const insertedReservations =
        reservationRows.length > 0
          ? await db.insert(schema.reservations).values(reservationRows).returning({ id: schema.reservations.id })
          : [];
      const reservationIdByCode = new Map(
        envelope.reservations.map((reservation, index) => [reservation.code, insertedReservations[index]!.id] as const)
      );

      const nightRows = envelope.reservations.flatMap((reservation) =>
        reservation.nightly.map((night) => ({
          tenantId,
          reservationId: reservationIdByCode.get(reservation.code)!,
          stayDate: night.date,
          amountMinor: night.amountMinor,
          currency: reservation.currency ?? tenant.currency
        }))
      );
      if (nightRows.length > 0) await db.insert(schema.reservationRateNights).values(nightRows);

      // Stays exist only for reservations that still hold a room or are closed:
      // a cancelled/no-show reservation is commercial history, not a stay.
      const stayStateByReservation = new Map<string, StayState>();
      for (const reservation of envelope.reservations) {
        if (reservation.state === 'confirmed' || reservation.state === 'provisional') {
          stayStateByReservation.set(reservation.code, 'awaiting');
        } else if (reservation.state === 'completed') {
          stayStateByReservation.set(reservation.code, 'finished');
        }
      }
      const stayRows = envelope.reservations
        .filter((reservation) => stayStateByReservation.has(reservation.code))
        .map((reservation) => ({
          tenantId,
          reservationId: reservationIdByCode.get(reservation.code)!,
          roomId: roomIdByCode.get(reservation.roomCode)!,
          checkIn: reservation.checkIn,
          checkOut: reservation.checkOut,
          state: stayStateByReservation.get(reservation.code)!
        }));
      const insertedStays =
        stayRows.length > 0 ? await db.insert(schema.stays).values(stayRows).returning({ id: schema.stays.id }) : [];
      const stayIdByReservation = new Map<string, string>();
      envelope.reservations
        .filter((reservation) => stayStateByReservation.has(reservation.code))
        .forEach((reservation, index) => stayIdByReservation.set(reservation.code, insertedStays[index]!.id));

      // Opening balances become a single charge on an open folio: the residual the
      // old system declares is the receivable the new one must collect. Payments
      // are not replayed (non-fiscal scope, DEC-06); they only reconcile the export.
      let folios = 0;
      let openingBalanceMinor = 0;
      let openingBalancesSkipped = 0;
      for (const balance of envelope.openBalances) {
        const reservationId = reservationIdByCode.get(balance.reservationCode);
        const stayId = stayIdByReservation.get(balance.reservationCode);
        if (!reservationId || !stayId || balance.balanceMinor <= 0) {
          openingBalancesSkipped += 1;
          continue;
        }
        const currency = envelope.reservations.find((r) => r.code === balance.reservationCode)?.currency ?? tenant.currency;
        const [folio] = await db
          .insert(schema.folios)
          .values({ tenantId, stayId, reservationId, currency, status: 'open', openedBy: userId })
          .returning({ id: schema.folios.id });
        await db.insert(schema.folioMovements).values({
          tenantId,
          folioId: folio!.id,
          movementType: 'charge',
          source: 'manual',
          description: 'Saldo iniziale da migrazione (run ' + id + ')',
          amountMinor: balance.balanceMinor,
          currency,
          stayDate: null,
          businessDate: null,
          createdBy: userId
        });
        folios += 1;
        openingBalanceMinor += balance.balanceMinor;
      }

      const counts: MigrationAppliedCountsDto = {
        roomsCreated: newRooms.length,
        roomsReused,
        guestsCreated: newGuests.length,
        guestsReused,
        reservations: reservationRows.length,
        rateNights: nightRows.length,
        stays: stayRows.length,
        folios,
        openingBalanceMinor,
        openingBalancesSkipped
      };

      const [updated] = await db
        .update(schema.migrationRuns)
        .set({ status: 'applied', appliedBy: userId, appliedAt: new Date(), applyNote: note, appliedCounts: counts })
        .where(eq(schema.migrationRuns.id, id))
        .returning();

      await this.audit.log(db, tenantId, {
        entityType: 'tenant',
        entityId: tenantId,
        action: 'migration.applied',
        reason:
          note +
          ': ' +
          counts.roomsCreated +
          ' rooms, ' +
          counts.guestsCreated +
          ' guests, ' +
          counts.reservations +
          ' reservations, ' +
          counts.stays +
          ' stays, ' +
          counts.folios +
          ' opening folios',
        actorId: userId
      });

      return updated!;
    });

    return toDto(saved);
  }
}
