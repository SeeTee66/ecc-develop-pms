import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, desc, eq, ilike, isNull, or, sql } from 'drizzle-orm';
import * as schema from '../db/schema';
import { TENANT_DB, TenantDb } from '../db/tenant-db';
import type { CreateGuestRequest, GuestDto, SetGuestConsentRequest, UpdateGuestRequest } from '@resmart/contracts';
import { AuditService } from '../audit/audit.service';

function toDto(row: schema.GuestRow): GuestDto {
  return {
    id: row.id,
    firstName: row.firstName,
    lastName: row.lastName,
    email: row.email,
    phone: row.phone,
    language: row.language,
    notes: row.notes,
    marketingConsent: row.marketingConsent,
    consentSource: row.consentSource,
    consentAt: row.consentAt ? row.consentAt.toISOString() : null,
    anonymisedAt: row.anonymisedAt ? row.anonymisedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString()
  };
}

/**
 * Guest registry (T3.1, FR-11). Consent is recorded with source and timestamp —
 * an opt-out clears the timestamp instead of pretending the consent never existed.
 * Anonymisation (GDPR erasure) keeps the stay history but drops the identity.
 */
@Injectable()
export class GuestsService {
  constructor(
    @Inject(TENANT_DB) private readonly tenantDb: TenantDb,
    private readonly audit: AuditService
  ) {}

  async create(tenantId: string, actorId: string | undefined, body: CreateGuestRequest): Promise<GuestDto> {
    const email = body.email ? body.email.trim().toLowerCase() : null;
    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      if (email) {
        const [existing] = await db
          .select({ id: schema.guests.id })
          .from(schema.guests)
          .where(and(eq(schema.guests.tenantId, tenantId), sql`lower(${schema.guests.email}) = ${email}`));
        if (existing) throw new ConflictException({ code: 'GUEST_EXISTS', message: `guest with email ${email} already exists` });
      }

      const [row] = await db
        .insert(schema.guests)
        .values({
          tenantId,
          firstName: body.firstName.trim(),
          lastName: body.lastName.trim(),
          email,
          phone: body.phone ?? null,
          language: (body.language ?? 'it').toLowerCase(),
          notes: body.notes ?? null,
          consentSource: null
        })
        .returning();

      await this.audit.log(db, tenantId, {
        entityType: 'guest',
        entityId: row!.id,
        action: 'guest.created',
        reason: `${row!.firstName} ${row!.lastName}`,
        actorId
      });
      return toDto(row!);
    });
  }

  async list(tenantId: string, q?: string): Promise<GuestDto[]> {
    return this.tenantDb.withTenant(tenantId, async (db) => {
      const search = q?.trim();
      const rows = await db
        .select()
        .from(schema.guests)
        .where(
          search
            ? or(
                ilike(schema.guests.firstName, `%${search}%`),
                ilike(schema.guests.lastName, `%${search}%`),
                ilike(schema.guests.email, `%${search}%`)
              )
            : isNull(schema.guests.anonymisedAt)
        )
        .orderBy(desc(schema.guests.createdAt))
        .limit(200);
      return rows.map(toDto);
    });
  }

  async get(tenantId: string, id: string): Promise<GuestDto> {
    return this.tenantDb.withTenant(tenantId, async (db) => {
      const [row] = await db.select().from(schema.guests).where(eq(schema.guests.id, id));
      if (!row) throw new NotFoundException({ code: 'NOT_FOUND', message: `guest ${id} not found` });
      return toDto(row);
    });
  }

  async update(tenantId: string, actorId: string | undefined, id: string, body: UpdateGuestRequest): Promise<GuestDto> {
    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      const [existing] = await db.select().from(schema.guests).where(eq(schema.guests.id, id));
      if (!existing) throw new NotFoundException({ code: 'NOT_FOUND', message: `guest ${id} not found` });
      if (existing.anonymisedAt) throw new ConflictException({ code: 'GUEST_ANONYMISED', message: 'guest was anonymised' });

      const [row] = await db
        .update(schema.guests)
        .set({
          firstName: body.firstName?.trim() ?? existing.firstName,
          lastName: body.lastName?.trim() ?? existing.lastName,
          phone: body.phone === undefined ? existing.phone : body.phone,
          language: body.language?.toLowerCase() ?? existing.language,
          notes: body.notes === undefined ? existing.notes : body.notes,
          updatedAt: new Date()
        })
        .where(eq(schema.guests.id, id))
        .returning();

      await this.audit.log(db, tenantId, {
        entityType: 'guest',
        entityId: id,
        action: 'guest.updated',
        reason: 'anagrafica aggiornata',
        actorId
      });
      return toDto(row!);
    });
  }

  async setConsent(tenantId: string, actorId: string | undefined, id: string, body: SetGuestConsentRequest): Promise<GuestDto> {
    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      const [existing] = await db.select().from(schema.guests).where(eq(schema.guests.id, id));
      if (!existing) throw new NotFoundException({ code: 'NOT_FOUND', message: `guest ${id} not found` });

      const [row] = await db
        .update(schema.guests)
        .set({
          marketingConsent: body.granted,
          consentSource: body.granted ? body.source : existing.consentSource,
          consentAt: body.granted ? new Date() : null,
          updatedAt: new Date()
        })
        .where(eq(schema.guests.id, id))
        .returning();

      await this.audit.log(db, tenantId, {
        entityType: 'guest',
        entityId: id,
        action: body.granted ? 'guest.consent_granted' : 'guest.consent_withdrawn',
        reason: body.source,
        actorId
      });
      return toDto(row!);
    });
  }

  /** GDPR erasure: identity removed, stay history preserved. */
  async anonymise(tenantId: string, actorId: string | undefined, id: string): Promise<GuestDto> {
    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      const [existing] = await db.select().from(schema.guests).where(eq(schema.guests.id, id));
      if (!existing) throw new NotFoundException({ code: 'NOT_FOUND', message: `guest ${id} not found` });
      if (existing.anonymisedAt) return toDto(existing);

      const [row] = await db
        .update(schema.guests)
        .set({
          firstName: 'Ospite',
          lastName: 'Anonimizzato',
          email: null,
          phone: null,
          notes: null,
          marketingConsent: false,
          consentAt: null,
          anonymisedAt: new Date(),
          updatedAt: new Date()
        })
        .where(eq(schema.guests.id, id))
        .returning();

      await this.audit.log(db, tenantId, {
        entityType: 'guest',
        entityId: id,
        action: 'guest.anonymised',
        reason: 'richiesta di cancellazione (GDPR)',
        actorId
      });
      return toDto(row!);
    });
  }

  /**
   * Internal: find-or-create by e-mail, used when a reservation is taken.
   * Never fails the sale because of the registry — the caller decides.
   */
  async ensureFor(
    db: Parameters<Parameters<TenantDb['withTenantTx']>[1]>[0],
    tenantId: string,
    email: string | undefined,
    guestName: string,
    source: 'reception' | 'booking_engine'
  ): Promise<string | null> {
    if (!email) return null;
    const normalised = email.trim().toLowerCase();
    if (!normalised) return null;

    const [existing] = await db
      .select({ id: schema.guests.id })
      .from(schema.guests)
      .where(and(eq(schema.guests.tenantId, tenantId), sql`lower(${schema.guests.email}) = ${normalised}`));
    if (existing) return existing.id;

    const parts = guestName.trim().split(/\s+/);
    const lastName = parts.length > 1 ? parts.slice(1).join(' ') : parts[0]!;
    const firstName = parts.length > 1 ? parts[0]! : '—';

    const [created] = await db
      .insert(schema.guests)
      .values({ tenantId, firstName, lastName, email: normalised, consentSource: source })
      .returning({ id: schema.guests.id });
    return created?.id ?? null;
  }
}
