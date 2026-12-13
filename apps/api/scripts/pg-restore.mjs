#!/usr/bin/env node
/**
 * RESMART logical restore / backup verification (X.1, DEC-17).
 *
 *   node scripts/pg-restore.mjs --dir backups/resmart-<ts> --url "$TARGET_URL"
 *   node scripts/pg-restore.mjs --dir backups/resmart-<ts> --verify-only
 *
 * Restore is a full disaster-recovery procedure: checks manifest integrity and
 * every file checksum, requires an EMPTY target database (unless --force),
 * applies the repository migrations, checks the schema fingerprint against the
 * one recorded at backup time, then loads every table parents-first inside one
 * transaction with foreign keys enforced, resets identity sequences, and
 * compares row counts with the manifest. Any mismatch rolls the whole load back.
 *
 * Target must be reachable as a superuser/owner (migrations create extensions
 * and grants). The application role `resmart_app` must already exist: the DR
 * runbook creates it from the secret store, the tool only verifies it.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import {
  decryptFile,
  dependencyOrder,
  deriveKey,
  listTables,
  parseArgs,
  parseDbUrl,
  qualified,
  readJournal,
  readManifest,
  schemaFingerprint,
  verifyBackup
} from './pg-backup-lib.mjs';

const INSERT_BATCH = 500;
const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_MIGRATIONS = path.resolve(SCRIPT_DIR, '../drizzle');

function quote(name) {
  return `"${String(name).replace(/"/g, '""')}"`;
}

function convert(value, type) {
  if (value === null || value === undefined) return null;
  if (type === 'jsonb' || type === 'json') return JSON.stringify(value);
  return value;
}

function readTableRows(backupDir, table, key) {
  const file = path.join(backupDir, table.file);
  const buffer = key ? decryptFile(file, key) : fs.readFileSync(file);
  const rows = [];
  for (const line of buffer.toString('utf8').split('\n')) {
    if (line.trim() === '') continue;
    rows.push(JSON.parse(line));
  }
  return rows;
}

async function checkTarget(client, manifest) {
  const { rows: version } = await client.query(`select current_setting('server_version') as v, current_setting('server_version_num') as n`);
  const targetMajor = Math.floor(Number(version[0].n) / 10000);
  const sourceMajor = Number.parseInt(manifest.serverVersion.split('.')[0], 10);
  if (Number.isFinite(sourceMajor) && targetMajor < sourceMajor) {
    throw new Error(`target PostgreSQL ${version[0].v} is older than the backup server ${manifest.serverVersion}`);
  }
  const { rows: tables } = await client.query(
    `select count(*)::int as n from information_schema.tables
      where table_schema not in ('pg_catalog', 'information_schema')`
  );
  return { version: version[0].v, targetMajor, sourceMajor, existingTables: tables[0].n };
}

async function ensureAppRole(client) {
  const { rows } = await client.query(`select 1 from pg_roles where rolname = 'resmart_app'`);
  if (rows.length === 0) {
    throw new Error(
      "role resmart_app does not exist on the target cluster: create it first " +
        "(apply role creation from the secret store) — migrations grant privileges to it"
    );
  }
}

async function applyMigrations(client, migrationsDir) {
  const journal = readJournal(migrationsDir);
  for (const entry of journal) {
    const sql = fs.readFileSync(path.join(migrationsDir, `${entry.tag}.sql`), 'utf8');
    await client.query('begin');
    try {
      await client.query(sql);
      await client.query('commit');
    } catch (error) {
      await client.query('rollback').catch(() => undefined);
      throw new Error(`migration ${entry.tag} failed on the restore target: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  // Record the journal exactly as the official drizzle migrator would, so the
  // restored database is upgradeable by the normal migrator afterwards.
  await client.query('create schema if not exists drizzle');
  await client.query('create table if not exists drizzle.__drizzle_migrations (id serial primary key, hash text not null, created_at bigint)');
  for (const entry of journal) {
    const sql = fs.readFileSync(path.join(migrationsDir, `${entry.tag}.sql`), 'utf8');
    const hash = crypto.createHash('sha256').update(sql).digest('hex');
    await client.query('insert into drizzle.__drizzle_migrations (hash, created_at) values ($1, $2)', [hash, entry.when]);
  }
  return journal.length;
}

async function loadTable(client, table, rows) {
  if (rows.length === 0) return 0;
  const columns = table.columns.map((c) => quote(c.name)).join(', ');
  const identity = table.identityColumns.length > 0 ? 'overriding system value ' : '';
  let inserted = 0;
  for (let start = 0; start < rows.length; start += INSERT_BATCH) {
    const batch = rows.slice(start, start + INSERT_BATCH);
    const values = [];
    const params = [];
    for (const row of batch) {
      const placeholders = table.columns.map((c) => {
        params.push(convert(row[c.name], c.type));
        return `$${params.length}`;
      });
      values.push(`(${placeholders.join(', ')})`);
    }
    await client.query(
      `insert into ${qualified(table.schema, table.table)} (${columns}) ${identity}values ${values.join(', ')}`,
      params
    );
    inserted += batch.length;
  }
  return inserted;
}

async function resetIdentity(client, table) {
  for (const columnName of table.identityColumns) {
    const seq = `pg_get_serial_sequence($1, $2)`;
    await client.query(
      `select setval(${seq}, coalesce((select max(${quote(columnName)}) from ${qualified(table.schema, table.table)}), 1),
              (select count(*) from ${qualified(table.schema, table.table)}) > 0)`,
      [`${quote(table.schema)}.${quote(table.table)}`, columnName]
    );
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  let dirArg = typeof args.dir === 'string' ? args.dir : null;
  const latestRoot = typeof args.latest === 'string' ? path.resolve(args.latest) : null;
  if (!dirArg && latestRoot) {
    const candidates = fs
      .readdirSync(latestRoot)
      .filter((entry) => fs.existsSync(path.join(latestRoot, entry, 'manifest.json')))
      .map((entry) => ({ entry, mtime: fs.statSync(path.join(latestRoot, entry)).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime);
    if (candidates.length === 0) throw new Error(`no backup found under ${latestRoot}`);
    dirArg = path.join(latestRoot, candidates[0].entry);
  }
  if (!dirArg) throw new Error('--dir (or --latest) is required');
  const backupDir = path.resolve(dirArg);
  const manifest = readManifest(backupDir);
  const envKey = process.env.BACKUP_ENCRYPTION_KEY;
  const passphrase = typeof args.key === 'string' ? args.key : envKey && envKey.length > 0 ? envKey : null;
  const key = manifest.encryption && passphrase ? deriveKey(passphrase, manifest.encryption.salt) : null;
  verifyBackup(manifest, backupDir, key);

  if (args['verify-only']) {
    console.log(JSON.stringify({ ok: true, verified: true, backup: backupDir, tables: manifest.totals.tables, rows: manifest.totals.rows }));
    return;
  }

  const url = typeof args.url === 'string' ? args.url : process.env.DATABASE_URL;
  if (!url) throw new Error('--url (or DATABASE_URL) is required for restore');
  const migrationsDir =
    typeof args['migrations-dir'] === 'string' ? path.resolve(args['migrations-dir']) : DEFAULT_MIGRATIONS;

  const started = Date.now();
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const target = await checkTarget(client, manifest);
    if (target.existingTables > 0 && !args.force) {
      throw new Error(
        `target database already contains ${target.existingTables} tables: restore needs an empty database ` +
          '(use --force only after confirming it is disposable)'
      );
    }
    await ensureAppRole(client);
    const migrationCount = await applyMigrations(client, migrationsDir);

    const liveTables = await listTables(client);
    const liveFingerprint = schemaFingerprint(liveTables);
    if (liveFingerprint !== manifest.schemaFingerprint) {
      // Say WHICH table/column differs: a bare hash sends the operator hunting.
      const live = new Map(liveTables.map((t) => [`${t.schema}.${t.table}`, t.columns.map((c) => c.name).join(',')]));
      const backed = new Map(manifest.tables.map((t) => [`${t.schema}.${t.table}`, t.columns.map((c) => c.name).join(',')]));
      const onlyInBackup = [...backed.keys()].filter((k) => !live.has(k));
      const onlyInTarget = [...live.keys()].filter((k) => !backed.has(k));
      const colDiff = [...backed.keys()]
        .filter((k) => live.has(k) && live.get(k) !== backed.get(k))
        .map((k) => `${k}: backup(${backed.get(k)}) vs target(${live.get(k)})`);
      const detail = [
        onlyInBackup.length ? `only in backup: ${onlyInBackup.slice(0, 5).join(', ')}` : '',
        onlyInTarget.length ? `only in target: ${onlyInTarget.slice(0, 5).join(', ')}` : '',
        colDiff.length ? `column drift: ${colDiff.slice(0, 3).join(' | ')}` : ''
      ]
        .filter(Boolean)
        .join('; ');
      throw new Error(
        `schema fingerprint mismatch: the backup was taken from a different schema revision ` +
          `(backup ${manifest.schemaFingerprint.slice(0, 12)}, target ${liveFingerprint.slice(0, 12)}). ` +
          `Migration count applied on target: ${migrationCount}. ${detail || 'no table-level difference found'}. ` +
          'Upgrade the backup to the current migrations before restoring.'
      );
    }

    const order = await dependencyOrder(client, manifest.tables);
    const loaded = [];
    await client.query('begin');
    try {
      for (const table of order) {
        const rows = readTableRows(backupDir, table, key);
        if (rows.length !== table.rows) {
          throw new Error(`${table.schema}.${table.table}: manifest says ${table.rows} rows, file has ${rows.length}`);
        }
        const inserted = await loadTable(client, table, rows);
        await resetIdentity(client, table);
        await client.query(`analyze ${qualified(table.schema, table.table)}`);
        loaded.push({ table: `${table.schema}.${table.table}`, rows: inserted });
      }
      await client.query('commit');
    } catch (error) {
      await client.query('rollback').catch(() => undefined);
      throw error;
    }

    const elapsedMs = Date.now() - started;
    console.log(
      JSON.stringify({
        ok: true,
        restored: true,
        backup: backupDir,
        database: parseDbUrl(url).database,
        targetVersion: target.version,
        migrationsApplied: migrationCount,
        tables: loaded.length,
        rows: loaded.reduce((sum, t) => sum + t.rows, 0),
        elapsedMs
      })
    );
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error(`restore failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
