import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import * as schema from '../db/schema';
import { TENANT_DB, TenantDb } from '../db/tenant-db';
import type {
  ConsentCodeDto,
  OrganizationDto,
  OrganizationPropertyKpiDto,
  PropertyGrantDto
} from '@resmart/contracts';
import { AuditService } from '../audit/audit.service';

const CONSENT_TTL_MS = 24 * 60 * 60 * 1000;

function hash(code: string): string {
  return createHash('sha256').update(code.trim().toUpperCase()).digest('hex');
}

/**
 * Organizations over properties (T4.3, DEC-19/20/21/22, option B):
 * - the tenant stays the property and RLS is untouched (ARCH-01);
 * - an organization only *aggregates* properties whose admin issued a one-time
 *   consent code: the org admin cannot attach a property by guessing its slug;
 * - every aggregate read is audited, and the property can revoke at any time.
 */
@Injectable()
export class OrganizationsService {
  constructor(
    @Inject(TENANT_DB) private readonly tenantDb: TenantDb,
    private readonly audit: AuditService
  ) {}

  async listForUser(userId: string): Promise<OrganizationDto[]> {
    return this.tenantDb.withAdmin(async (db) => {
      const rows = await db
        .select({ id: schema.organizations.id, name: schema.organizations.name, role: schema.organizationMembers.role })
        .from(schema.organizationMembers)
        .innerJoin(schema.organizations, eq(schema.organizations.id, schema.organizationMembers.organizationId))
        .where(eq(schema.organizationMembers.userId, userId));
      return rows;
    });
  }

  async create(tenantId: string, userId: string, name: string): Promise<OrganizationDto> {
    return this.tenantDb.withAdminTx(async (db) => {
      const [org] = await db.insert(schema.organizations).values({ name: name.trim(), createdBy: userId }).returning();
      await db.insert(schema.organizationMembers).values({ organizationId: org!.id, userId, role: 'org_admin' });
      await this.audit.log(db, tenantId, {
        entityType: 'tenant',
        entityId: org!.id,
        action: 'organization.created',
        reason: org!.name,
        actorId: userId
      });
      return { id: org!.id, name: org!.name, role: 'org_admin' as const };
    });
  }

  /** Property admin issues the code; only its hash is stored, valid 24h, single use. */
  async issueConsentCode(tenantId: string, userId: string): Promise<ConsentCodeDto> {
    return this.tenantDb.withAdminTx(async (db) => {
      const code = randomBytes(5).toString('hex').toUpperCase();
      const expiresAt = new Date(Date.now() + CONSENT_TTL_MS);
      await db.insert(schema.propertyConsentCodes).values({ tenantId, codeHash: hash(code), issuedBy: userId, expiresAt });
      await this.audit.log(db, tenantId, {
        entityType: 'tenant',
        entityId: tenantId,
        action: 'organization.consent_issued',
        reason: `expires ${expiresAt.toISOString()}`,
        actorId: userId
      });
      return { code, expiresAt: expiresAt.toISOString() };
    });
  }

  async grant(userId: string, organizationId: string, slug: string, consentCode: string): Promise<PropertyGrantDto> {
    await this.assertOrgAdmin(userId, organizationId);

    return this.tenantDb.withAdminTx(async (db) => {
      const [tenant] = await db.select().from(schema.tenants).where(eq(schema.tenants.slug, slug.trim()));
      if (!tenant) throw new NotFoundException({ code: 'NOT_FOUND', message: `property ${slug} not found` });

      const [consent] = await db
        .select()
        .from(schema.propertyConsentCodes)
        .where(
          and(
            eq(schema.propertyConsentCodes.tenantId, tenant.id),
            eq(schema.propertyConsentCodes.codeHash, hash(consentCode)),
            isNull(schema.propertyConsentCodes.usedAt),
            sql`${schema.propertyConsentCodes.expiresAt} > now()`
          )
        );
      if (!consent) throw new ConflictException({ code: 'CONSENT_INVALID', message: 'consent code is invalid, expired or already used' });

      const [active] = await db
        .select({ id: schema.propertyGrants.id })
        .from(schema.propertyGrants)
        .where(
          and(
            eq(schema.propertyGrants.organizationId, organizationId),
            eq(schema.propertyGrants.tenantId, tenant.id),
            isNull(schema.propertyGrants.revokedAt)
          )
        );
      if (active) throw new ConflictException({ code: 'PROPERTY_ALREADY_GRANTED', message: 'property is already in this organization' });

      await db
        .update(schema.propertyConsentCodes)
        .set({ usedAt: new Date() })
        .where(eq(schema.propertyConsentCodes.id, consent.id));

      const [granted] = await db
        .insert(schema.propertyGrants)
        .values({ organizationId, tenantId: tenant.id, grantedBy: userId })
        .returning();

      await this.audit.log(db, tenant.id, {
        entityType: 'tenant',
        entityId: tenant.id,
        action: 'organization.property_granted',
        reason: `organization ${organizationId}`,
        actorId: userId
      });

      return {
        tenantId: tenant.id,
        slug: tenant.slug,
        name: tenant.name,
        grantedAt: granted!.grantedAt.toISOString()
      };
    });
  }

  async revoke(userId: string, organizationId: string, tenantId: string): Promise<void> {
    await this.assertOrgAdmin(userId, organizationId);
    await this.tenantDb.withAdminTx(async (db) => {
      const [grant] = await db
        .select()
        .from(schema.propertyGrants)
        .where(
          and(
            eq(schema.propertyGrants.organizationId, organizationId),
            eq(schema.propertyGrants.tenantId, tenantId),
            isNull(schema.propertyGrants.revokedAt)
          )
        );
      if (!grant) throw new NotFoundException({ code: 'NOT_FOUND', message: 'active grant not found' });
      await db
        .update(schema.propertyGrants)
        .set({ revokedAt: new Date(), revokedBy: userId })
        .where(eq(schema.propertyGrants.id, grant.id));
      await this.audit.log(db, tenantId, {
        entityType: 'tenant',
        entityId: tenantId,
        action: 'organization.property_revoked',
        reason: `organization ${organizationId}`,
        actorId: userId
      });
    });
  }

  /** Consolidated view: one row per granted property, read with the admin pool. */
  async overview(userId: string, organizationId: string): Promise<OrganizationPropertyKpiDto[]> {
    const membership = await this.membership(userId, organizationId);
    if (!membership) throw new ForbiddenException({ code: 'FORBIDDEN', message: 'not a member of this organization' });

    const grants = await this.tenantDb.withAdmin((db) =>
      db
        .select({ tenantId: schema.propertyGrants.tenantId })
        .from(schema.propertyGrants)
        .where(and(eq(schema.propertyGrants.organizationId, organizationId), isNull(schema.propertyGrants.revokedAt)))
    );
    if (grants.length === 0) return [];

    const ids = grants.map((g) => g.tenantId);
    return this.tenantDb.withAdmin(async (db) => {
      const tenants = await db.select().from(schema.tenants).where(inArray(schema.tenants.id, ids));
      const result: OrganizationPropertyKpiDto[] = [];

      for (const tenant of tenants) {
        const businessDate = tenant.businessDate ?? new Date().toISOString().slice(0, 10);
        const [rooms] = await db
          .select({ count: sql<number>`count(*)::int` })
          .from(schema.rooms)
          .where(and(eq(schema.rooms.tenantId, tenant.id), eq(schema.rooms.technicalState, 'available')));
        const [occupied] = await db
          .select({ count: sql<number>`count(*)::int` })
          .from(schema.stays)
          .where(and(eq(schema.stays.tenantId, tenant.id), eq(schema.stays.state, 'in_house')));
        const [arrivals] = await db
          .select({ count: sql<number>`count(*)::int` })
          .from(schema.reservations)
          .where(
            and(
              eq(schema.reservations.tenantId, tenant.id),
              eq(schema.reservations.checkIn, businessDate),
              inArray(schema.reservations.state, ['confirmed', 'provisional'])
            )
          );
        const [departures] = await db
          .select({ count: sql<number>`count(*)::int` })
          .from(schema.reservations)
          .where(and(eq(schema.reservations.tenantId, tenant.id), eq(schema.reservations.checkOut, businessDate)));
        const [revenue] = await db
          .select({ total: sql<number>`coalesce(sum(${schema.reservations.totalMinor}), 0)::int` })
          .from(schema.reservations)
          .where(
            and(
              eq(schema.reservations.tenantId, tenant.id),
              sql`${schema.reservations.createdAt} > now() - interval '30 days'`,
              inArray(schema.reservations.state, ['provisional', 'confirmed', 'completed'])
            )
          );

        result.push({
          tenantId: tenant.id,
          slug: tenant.slug,
          name: tenant.name,
          rooms: rooms?.count ?? 0,
          occupied: occupied?.count ?? 0,
          arrivalsToday: arrivals?.count ?? 0,
          departuresToday: departures?.count ?? 0,
          revenue30d: { amount: revenue?.total ?? 0, currency: 'EUR' }
        });

        await this.audit.log(db, tenant.id, {
          entityType: 'tenant',
          entityId: tenant.id,
          action: 'organization.overview_read',
          reason: `organization ${organizationId}`,
          actorId: userId
        });
      }
      return result;
    });
  }

  private async membership(userId: string, organizationId: string): Promise<{ role: 'org_admin' | 'org_viewer' } | null> {
    return this.tenantDb.withAdmin(async (db) => {
      const [row] = await db
        .select({ role: schema.organizationMembers.role })
        .from(schema.organizationMembers)
        .where(and(eq(schema.organizationMembers.organizationId, organizationId), eq(schema.organizationMembers.userId, userId)));
      return row ?? null;
    });
  }

  private async assertOrgAdmin(userId: string, organizationId: string): Promise<void> {
    const membership = await this.membership(userId, organizationId);
    if (!membership) throw new ForbiddenException({ code: 'FORBIDDEN', message: 'not a member of this organization' });
    if (membership.role !== 'org_admin') throw new ForbiddenException({ code: 'FORBIDDEN', message: 'organization admin role required' });
  }

  /** Guard used by the controller before any write on a property grant. */
  static assertSlug(slug: string): string {
    const trimmed = slug.trim().toLowerCase();
    if (!/^[a-z0-9-]{2,80}$/.test(trimmed)) throw new BadRequestException({ code: 'VALIDATION', message: 'invalid property slug' });
    return trimmed;
  }
}
