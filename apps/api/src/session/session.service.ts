import { Inject, Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import { TENANT_DB } from '../db/tenant-db';
import type { TenantDb } from '../db/tenant-db';
import type { MeDto } from '@resmart/contracts';
import { DomainError } from '../common/errors';
import { permissionsForRole } from '../auth/permissions';

/**
 * Session context (GET /me) — everything the web shell needs before any other
 * call: who I am, which tenant, and the tenant's business date (FR-03-01/02, UX-03).
 */
@Injectable()
export class SessionService {
  constructor(@Inject(TENANT_DB) private readonly tenantDb: TenantDb) {}

  async me(tenantId: string, userId: string): Promise<MeDto> {
    // Admin pool: users/tenants are not app-role accessible (see 0002 grants).
    const [user] = await this.tenantDb.withAdmin(async (db) =>
      db
        .select({ id: schema.users.id, name: schema.users.name, role: schema.users.role })
        .from(schema.users)
        .where(and(eq(schema.users.id, userId), eq(schema.users.tenantId, tenantId)))
        .limit(1)
    );
    if (!user) throw new DomainError('SESSION_INVALID', 'token user no longer exists');

    const [tenant] = await this.tenantDb.withAdmin(async (db) =>
      db.select().from(schema.tenants).where(eq(schema.tenants.id, tenantId)).limit(1)
    );
    if (!tenant) throw new DomainError('TENANT_NOT_FOUND', `tenant ${tenantId} not found`);

    return {
      user: { id: user.id, name: user.name, role: user.role },
      tenant: {
        id: tenant.id,
        slug: tenant.slug,
        name: tenant.name,
        timezone: tenant.timezone,
        currency: tenant.currency,
        businessDate: tenant.businessDate,
        createdAt: tenant.createdAt.toISOString()
      },
      permissions: permissionsForRole(user.role)
    };
  }
}
