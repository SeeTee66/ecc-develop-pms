import { Inject, Injectable } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import { TENANT_DB } from '../db/tenant-db';
import type { TenantDb } from '../db/tenant-db';
import { assertTimezone, todayIn } from '@resmart/domain';
import { DomainError, ValidationError } from '../common/errors';
import type { CreateTenantRequest, TenantDto } from '@resmart/contracts';
import { signUserToken } from '../auth/jwt';

function isAdminEmailUniqueViolation(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const pgError = error as { code?: unknown; constraint?: unknown };
  return pgError.code === '23505' && pgError.constraint === 'users_email_unique';
}

@Injectable()
export class TenantService {
  constructor(@Inject(TENANT_DB) private readonly tenantDb: TenantDb) {}

  /**
   * Bootstrap (T0): create a tenant and its first admin user, return an admin token.
   * Runs on the superuser pool — no RLS context exists yet, and this is the only
   * path that may write to `tenants` without a tenant GUC.
   */
  async create(body: CreateTenantRequest): Promise<TenantDto & { token: string }> {
    try {
      assertTimezone(body.timezone);
    } catch (e) {
      throw new ValidationError(`invalid IANA timezone: ${(e as Error).message}`);
    }

    const email = body.adminEmail.trim().toLowerCase();
    const passwordHash = await bcrypt.hash(body.adminPassword, 10);

    try {
      return await this.tenantDb.withAdminTx(async (db) => {
        const [existingAdmin] = await db
          .select({ id: schema.users.id })
          .from(schema.users)
          .where(eq(schema.users.email, email))
          .limit(1);
        if (existingAdmin) throw new DomainError('TENANT_ADMIN_EMAIL_TAKEN', 'admin email is already registered');

        const [tenant] = await db
          .insert(schema.tenants)
          .values({
            name: body.name,
            timezone: body.timezone,
            currency: body.currency ?? 'EUR',
            // Property-local calendar starts at "today" in the tenant's own timezone (FR-03-01/02).
            businessDate: todayIn(body.timezone).date
          })
          .returning();

        if (!tenant) throw new DomainError('INTERNAL', 'tenant insert returned no row');

        const [admin] = await db
          .insert(schema.users)
          .values({ tenantId: tenant.id, email, name: body.adminName, role: 'admin', passwordHash })
          .returning();

        if (!admin) throw new DomainError('INTERNAL', 'admin insert returned no row');

        return {
          id: tenant.id,
          name: tenant.name,
          timezone: tenant.timezone,
          currency: tenant.currency,
          businessDate: tenant.businessDate,
          createdAt: tenant.createdAt.toISOString(),
          token: signUserToken({ tenantId: tenant.id, userId: admin.id, role: 'admin' })
        };
      });
    } catch (error) {
      if (isAdminEmailUniqueViolation(error)) {
        throw new DomainError('TENANT_ADMIN_EMAIL_TAKEN', 'admin email is already registered');
      }
      throw error;
    }
  }

  /** Fetch a tenant by id (admin pool — used for the RLS GUC context). */
  async get(tenantId: string): Promise<TenantDto | null> {
    return this.tenantDb.withAdmin(async (db) => {
      const [row] = await db.select().from(schema.tenants).where(eq(schema.tenants.id, tenantId));
      if (!row) return null;
      return {
        id: row.id,
        name: row.name,
        timezone: row.timezone,
        currency: row.currency,
        businessDate: row.businessDate,
        createdAt: row.createdAt.toISOString()
      };
    });
  }

  /** The tenant's IANA timezone — needed for property-local date rules. */
  async getTimezone(tenantId: string): Promise<string> {
    const tenant = await this.get(tenantId);
    if (!tenant) throw new DomainError('TENANT_NOT_FOUND', `tenant ${tenantId} not found`);
    return tenant.timezone;
  }
}
