#!/usr/bin/env node
/**
 * `pnpm db:migrate` — apply the repository's SQL migrations with the official
 * drizzle migrator (same migrator the E2E stack and QA-25 use).
 *
 * Deploy ordering matters: this command owns schema only. It expects the
 * connection in DATABASE_URL to have DDL rights (the superuser in
 * docker-compose) and the application role to already exist — the role and its
 * grants are part of the cluster bootstrap, not of a migration.
 *
 * Exit codes: 0 applied (or nothing pending), 1 failure, 2 bad configuration.
 * Coverage: exercised by test/integration/migrations.spec.ts against a real
 * PostgreSQL; it is not a substitute for a backup before upgrading production.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';

const here = path.dirname(fileURLToPath(import.meta.url));
const migrationsFolder = process.env.MIGRATIONS_DIR ?? path.resolve(here, '../drizzle');
const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  console.error('db:migrate: DATABASE_URL is required (role with DDL rights)');
  process.exit(2);
}

const journalPath = path.join(migrationsFolder, 'meta', '_journal.json');
if (!fs.existsSync(journalPath)) {
  console.error(`db:migrate: journal not found at ${journalPath}`);
  process.exit(2);
}
const journal = JSON.parse(fs.readFileSync(journalPath, 'utf8'));
const total = Array.isArray(journal.entries) ? journal.entries.length : 0;

async function appliedCount(pool) {
  try {
    const { rows } = await pool.query('select count(*)::int as count from drizzle.__drizzle_migrations');
    return rows[0]?.count ?? 0;
  } catch {
    return 0; // schema absent: nothing applied yet
  }
}

const pool = new pg.Pool({ connectionString: databaseUrl, max: 1 });
try {
  await pool.query('select 1');
  const before = await appliedCount(pool);
  await migrate(drizzle(pool), { migrationsFolder });
  const after = await appliedCount(pool);
  const delta = after - before;
  console.log(`db:migrate: applied ${delta} migration(s); journal ${after}/${total}`);
  if (after > total) {
    console.error('db:migrate: journal has more entries than the migrations folder — diverged checkout?');
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`db:migrate failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
} finally {
  await pool.end().catch(() => undefined);
}
