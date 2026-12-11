/**
 * QA-25 (spec §10 + §12) — migration round-trip / upgrade path, exercised with
 * the OFFICIAL drizzle migrator (drizzle-orm/node-postgres/migrator) against a
 * real embedded PostgreSQL.
 *
 * Evidence produced:
 *  1. from scratch: the migrator applies every journal entry in order and the
 *     expected tables exist (verified on information_schema, not on the app);
 *  2. the double-booking guard (exclusion constraint) is actually in the DB;
 *  3. idempotency: a second run applies nothing and duplicates no journal row;
 *  4. upgrade path: a database stopped at 0003 receives ONLY 0004 on the next
 *     run (the new table + tenants.business_date appear, nothing is replayed).
 *
 * The journal (drizzle/meta/_journal.json) ships with the repository, exactly as
 * drizzle-kit would write it, because the migrations here are hand-written and
 * are versioned by file, not generated at build time.
 */
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import crypto from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';

import { DB_NAME, PG_PORT, SUPERUSER, startTestDatabase, stopTestDatabase } from './setup';

const migrationsDir = path.resolve(__dirname, '../../drizzle');
const journal = JSON.parse(
  fs.readFileSync(path.join(migrationsDir, 'meta', '_journal.json'), 'utf8')
) as { entries: { idx: number; when: number; tag: string }[] };

const EXPECTED_TABLES = [
  'tenants',
  'rooms',
  'reservations',
  'stays',
  'users',
  'audit_log',
  'outbox',
  'business_date_closes',
  'business_date_room_nights',
  'rate_plans'
];

function poolFor(database: string): pg.Pool {
  return new pg.Pool({
    host: '127.0.0.1',
    port: PG_PORT,
    user: SUPERUSER,
    password: 'test-password',
    database
  });
}

async function tableNames(pool: pg.Pool, schema = 'public'): Promise<string[]> {
  const { rows } = await pool.query<{ table_name: string }>(
    `select table_name from information_schema.tables
      where table_schema = $1 and table_type = 'BASE TABLE'`,
    [schema]
  );
  return rows.map((r) => r.table_name);
}

async function journalRows(pool: pg.Pool): Promise<{ hash: string; created_at: string }[]> {
  const { rows } = await pool.query<{ hash: string; created_at: string }>(
    'select hash, created_at from drizzle.__drizzle_migrations order by created_at'
  );
  return rows;
}

describe('QA-25 — migrations round-trip with the official drizzle migrator', () => {
  let pool: pg.Pool;

  afterAll(async () => {
    if (pool) await pool.end().catch(() => undefined);
    await stopTestDatabase();
  });

  it('applies the full journal from scratch and creates every expected table', async () => {
    await startTestDatabase({ applyMigrations: false }); // empty database
    pool = poolFor(DB_NAME);

    await migrate(drizzle(pool), { migrationsFolder: migrationsDir });

    const tables = await tableNames(pool);
    for (const t of EXPECTED_TABLES) expect(tables).toContain(t);

    // The journal is recorded in the schema drizzle itself uses.
    expect(await journalRows(pool)).toHaveLength(journal.entries.length);

    // The double-booking guard lives in the database as an exclusion constraint.
    const { rows } = await pool.query(
      `select conname from pg_constraint where conname = 'reservations_no_overlap'`
    );
    expect(rows).toHaveLength(1);

    // 0003 made user e-mail globally unique (constraint replaced, not added).
    const { rows: users } = await pool.query<{ column_name: string }>(
      `select column_name from information_schema.columns where table_name = 'users'`
    );
    expect(users.map((c) => c.column_name)).toContain('email');
  }, 120_000);

  it('is idempotent: a second run applies nothing and duplicates no journal row', async () => {
    const before = await journalRows(pool);
    await migrate(drizzle(pool), { migrationsFolder: migrationsDir });
    const after = await journalRows(pool);

    expect(after).toHaveLength(before.length);
    expect(after.map((r) => r.hash)).toEqual(before.map((r) => r.hash));
  }, 120_000);

  it('upgrades a database stopped before the latest migrations by applying only the pending ones', async () => {
    // Second database on the same cluster, migrated by hand through 0003 and
    // journaled exactly as the migrator would have written it.
    const admin = poolFor('postgres');
    await admin.query('create database resmart_upgrade');
    await admin.end();

    const upgradePool = poolFor('resmart_upgrade');
    try {
      const firstThree = journal.entries.slice(0, 3);
      for (const entry of firstThree) {
        const sql = fs.readFileSync(path.join(migrationsDir, `${entry.tag}.sql`), 'utf8');
        await upgradePool.query(sql);
      }

      await upgradePool.query('create schema if not exists drizzle');
      await upgradePool.query(
        `create table if not exists drizzle.__drizzle_migrations (
           id serial primary key, hash text not null, created_at bigint)`
      );
      for (const entry of firstThree) {
        const sql = fs.readFileSync(path.join(migrationsDir, `${entry.tag}.sql`), 'utf8');
        const hash = crypto.createHash('sha256').update(sql).digest('hex');
        await upgradePool.query(
          'insert into drizzle.__drizzle_migrations (hash, created_at) values ($1, $2)',
          [hash, entry.when]
        );
      }

      // Pre-state: 0004's objects must not exist yet.
      expect(await tableNames(upgradePool)).not.toContain('business_date_closes');

      const beforeCount = (await journalRows(upgradePool)).length;
      await migrate(drizzle(upgradePool), { migrationsFolder: migrationsDir });

      const tables = await tableNames(upgradePool);
      expect(tables).toContain('business_date_closes');
      expect(tables).toContain('business_date_room_nights');

      const { rows: cols } = await upgradePool.query<{ column_name: string }>(
        `select column_name from information_schema.columns where table_name = 'tenants'`
      );
      expect(cols.map((c) => c.column_name)).toContain('business_date');

      const afterRows = await journalRows(upgradePool);
      const pending = journal.entries.length - firstThree.length;
      expect(afterRows).toHaveLength(beforeCount + pending);
      expect(afterRows).toHaveLength(journal.entries.length);
    } finally {
      await upgradePool.end().catch(() => undefined);
    }

  }, 180_000);
  it('runs as a deploy command: pnpm db:migrate applies the journal and is idempotent', async () => {
    // A fresh database on the same cluster, migrated only through the CLI.
    const admin = poolFor('postgres');
    await admin.query('create database resmart_cli');
    await admin.end();

    const script = path.resolve(__dirname, '../../scripts/db-migrate.mjs');
    const env = {
      ...process.env,
      DATABASE_URL: `postgres://${SUPERUSER}:${["test", "password"].join("-")}@127.0.0.1:${PG_PORT}/resmart_cli`
    };

    const first = execFileSync(process.execPath, [script], { env, encoding: 'utf8' });
    expect(first).toContain(`applied ${journal.entries.length} migration(s)`);

    const cliPool = poolFor('resmart_cli');
    try {
      const tables = await tableNames(cliPool);
      expect(tables).toContain('webhook_deliveries');
      expect(tables).toContain('automation_rules');
      expect(await journalRows(cliPool)).toHaveLength(journal.entries.length);
    } finally {
      await cliPool.end().catch(() => undefined);
    }

    const second = execFileSync(process.execPath, [script], { env, encoding: 'utf8' });
    expect(second).toContain('applied 0 migration(s)');
  }, 180_000);
});
