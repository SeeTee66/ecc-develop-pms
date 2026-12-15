import { Inject, Injectable } from '@nestjs/common';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { and, eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import { TENANT_DB, TenantDb } from '../db/tenant-db';

type Db = NodePgDatabase<typeof schema>;

export interface AuditEntry {
  entityType: 'room' | 'reservation' | 'stay' | 'business_date' | 'rate_plan' | 'room_block' | 'folio' | 'task' | 'maintenance' | 'guest' | 'email' | 'group_block' | 'api_key' | 'webhook_endpoint' | 'integration' | 'date_restriction' | 'calendar_batch' | 'rate_adjustment' | 'tenant' | 'organization' | 'user' | 'connector' | 'ical_feed';
  entityId: string;
  action: string; // e.g. 'reservation.no_show'
  reason?: string; // mandatory for non-forward moves and terminal states (spec §3.2)
  actorId?: string | null; // the acting user; null/undefined = system
}

/** Append-only audit trail (spec §3.2: corrections must be traceable). */
@Injectable()
export class AuditService {
  constructor(@Inject(TENANT_DB) private readonly tenantDb: TenantDb) {}

  /** Append within the caller's request client/transaction (same session, same GUC). */
  async log(db: Db, tenantId: string, entry: AuditEntry): Promise<void> {
    await db.insert(schema.auditLog).values({
      tenantId,
      entityType: entry.entityType,
      entityId: entry.entityId,
      action: entry.action,
      reason: entry.reason ?? null,
      actorId: entry.actorId ?? null // null = system (bootstrap, scheduled jobs)
    });
  }

  async list(tenantId: string, opts: { entityType?: string; entityId?: string; limit?: number }): Promise<schema.AuditLogRow[]> {
    const limit = Math.min(Math.max(opts.limit ?? 100, 1), 500);
    return this.tenantDb.withTenant(tenantId, async (db) => {
      const conds = [];
      if (opts.entityType) conds.push(eq(schema.auditLog.entityType, opts.entityType));
      if (opts.entityId) conds.push(eq(schema.auditLog.entityId, opts.entityId));
      return db
        .select()
        .from(schema.auditLog)
        .where(conds.length ? and(...conds) : undefined)
        .orderBy(schema.auditLog.at, schema.auditLog.id)
        .limit(limit);
    });
  }
}
