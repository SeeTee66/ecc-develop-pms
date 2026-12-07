import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { Pool, PoolClient } from 'pg';
import * as schema from './schema';

export const TENANT_DB = Symbol('TENANT_DB');
type Db = NodePgDatabase<typeof schema>;

/**
 * Multi-tenant data access (spec §3.1).
 * - appPool: the non-superuser role `resmart_app`; RLS is enforced by Postgres itself.
 * - adminPool: superuser, used ONLY for tenant bootstrap (before any token exists).
 * Every request runs on a dedicated client with the session GUC resmart.tenant_id set;
 * the GUC is reset on release so a pooled client can never leak another tenant's rows.
 */
export class TenantDb {
  constructor(
    private readonly adminPool: Pool,
    private readonly appPool: Pool
  ) {}

  async withTenant<T>(tenantId: string, fn: (db: Db) => Promise<T>): Promise<T> {
    const client = await this.appPool.connect();
    try {
      await client.query('SELECT set_config($1, $2, false)', ['resmart.tenant_id', tenantId]);
      const db = drizzle(client as unknown as PoolClient, { schema });
      return await fn(db);
    } finally {
      try {
        await client.query("SELECT set_config('resmart.tenant_id', NULL, false)");
      } catch {
        /* client may already be broken; release below */
      }
      client.release();
    }
  }

  async withAdmin<T>(fn: (db: Db) => Promise<T>): Promise<T> {
    const client = await this.adminPool.connect();
    try {
      return await fn(drizzle(client as unknown as PoolClient, { schema }));
    } finally {
      client.release();
    }
  }

  /** Run an administrative workflow atomically (e.g. tenant + first admin bootstrap). */
  async withAdminTx<T>(fn: (db: Db) => Promise<T>): Promise<T> {
    const client = await this.adminPool.connect();
    try {
      const db = drizzle(client as unknown as PoolClient, { schema });
      await client.query('BEGIN');
      try {
        const result = await fn(db);
        await client.query('COMMIT');
        return result;
      } catch (error) {
        try {
          await client.query('ROLLBACK');
        } catch {
          /* connection may be broken; release below */
        }
        throw error;
      }
    } finally {
      client.release();
    }
  }

  /**
   * Run fn inside a transaction on the tenant's app-pool client (RLS applies).
   * Used where read-then-write must be atomic: e.g. reservation create locks the
   * conflicting rows, then inserts — so two concurrent creates cannot both win.
   */
  async withTenantTx<T>(tenantId: string, fn: (db: Db) => Promise<T>): Promise<T> {
    const client = await this.appPool.connect();
    try {
      await client.query('SELECT set_config($1, $2, false)', ['resmart.tenant_id', tenantId]);
      const db = drizzle(client as unknown as PoolClient, { schema });
      await client.query('BEGIN');
      try {
        const result = await fn(db);
        await client.query('COMMIT');
        return result;
      } catch (err) {
        try {
          await client.query('ROLLBACK');
        } catch {
          /* connection may be broken; release below */
        }
        throw err;
      }
    } finally {
      try {
        await client.query("SELECT set_config('resmart.tenant_id', NULL, false)");
      } catch {
        /* client may already be broken; release below */
      }
      client.release();
    }
  }

  /**
   * Admin (superuser) client with the tenant RLC GUC set, inside a transaction.
   * Because every tenant table is FORCE-RLE, the superuser is scoped to this
   * tenant's rows exactly like the app role would be — but the client may also
   * write admin-only tables (tenants). Needed by workflows that must atomically
   * touch both: e.g. the business-date advance updates tenants AND the tenant-owned
   * close checkpoint + outbox + audit in one transaction.
   */
  async withTenantAdminTx<T>(tenantId: string, fn: (db: Db) => Promise<T>): Promise<T> {
    const client = await this.adminPool.connect();
    try {
      await client.query('SELECT set_config($1, $2, false)', ['resmart.tenant_id', tenantId]);
      const db = drizzle(client as unknown as PoolClient, { schema });
      await client.query('BEGIN');
      try {
        const result = await fn(db);
        await client.query('COMMIT');
        return result;
      } catch (err) {
        try {
          await client.query('ROLLBACK');
        } catch {
          /* connection may be broken; release below */
        }
        throw err;
      }
    } finally {
      try {
        await client.query("SELECT set_config('resmart.tenant_id', NULL, false)");
      } catch {
        /* client may already be broken; release below */
      }
      client.release();
    }
  }
}
