#!/usr/bin/env node
/**
 * Create an empty database on a cluster (DR drill helper, X.1/X.3).
 *
 *   node apps/api/scripts/pg-create-db.mjs --url "$ADMIN_URL" --name resmart_drill
 *
 * `--url` must point at an existing database on the same cluster (e.g. `postgres`).
 * Refuses to touch an existing database: a drill is never destructive.
 */
import pg from 'pg';
import { parseArgs } from './pg-backup-lib.mjs';

const args = parseArgs(process.argv.slice(2));
const url = typeof args.url === 'string' ? args.url : process.env.DATABASE_URL;
const name = typeof args.name === 'string' ? args.name : null;
if (!url || !name) throw new Error('--url and --name are required');
if (!/^[a-z][a-z0-9_]{2,62}$/.test(name)) throw new Error('--name must match ^[a-z][a-z0-9_]{2,62}$');

const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  const exists = await client.query('select 1 from pg_database where datname = $1', [name]);
  if (exists.rowCount !== 0) throw new Error(`database ${name} already exists: choose a new drill name`);
  await client.query(`create database ${name}`);
  console.log(JSON.stringify({ ok: true, created: name }));
} catch (error) {
  console.error(`create-db failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
} finally {
  await client.end();
}
