#!/usr/bin/env node
/**
 * RESMART logical backup (X.1, DEC-17).
 *
 *   node scripts/pg-backup.mjs --url "$DATABASE_URL" --out backups/resmart-<ts>
 *
 * Exports every tenant table inside ONE REPEATABLE READ snapshot, so rows in
 * different tables are mutually consistent (no reservation without its tenant).
 * Each row is rendered by PostgreSQL itself as JSON, which keeps date/timestamp
 * text exactly as stored. Writes a signed manifest with per-file SHA-256 and the
 * schema fingerprint; optionally encrypts every data file with AES-256-GCM.
 *
 * Run against production only with a real credential and an off-site
 * destination (see docs/runbook-backup-restore.md).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import {
  FORMAT,
  ensureDir,
  encryptFile,
  deriveKey,
  listTables,
  manifestIntegrity,
  parseArgs,
  parseDbUrl,
  pruneBackups,
  qualified,
  readJournal,
  schemaFingerprint,
  sha256File,
  stableJson
} from './pg-backup-lib.mjs';

const BATCH = 2000;
const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_MIGRATIONS = path.resolve(SCRIPT_DIR, '../drizzle');

function timestamp() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

function column(name) {
  return `"${String(name).replace(/"/g, '""')}"`;
}

/** jsonb_build_object takes pairs; the 45-column guard stays under its 100-arg limit. */
function rowExpression(columns) {
  if (columns.length > 45) {
    throw new Error(`table has ${columns.length} columns: row export supports at most 45`);
  }
  const pairs = columns.map((c) => {
    const literal = `'${c.name.replace(/'/g, "''")}'`;
    // bigint/numeric go through text: JSON numbers lose precision above 2^53.
    const expr = c.type === 'bigint' || c.type === 'numeric' ? `${column(c.name)}::text` : column(c.name);
    return `${literal}, to_jsonb(${expr})`;
  });
  return `jsonb_build_object(${pairs.join(', ')})`;
}

function writeLine(stream, line) {
  return new Promise((resolve, reject) => {
    stream.write(`${line}\n`, (error) => (error ? reject(error) : resolve()));
  });
}

async function exportTable(client, table, dir, key) {
  const file = path.join(dir, `${table.schema}.${table.table}.jsonl`);
  const stream = fs.createWriteStream(file);
  const pk = table.primaryKey;
  const orderBy = pk.map(column).join(', ');
  const pkTuple = pk.map(column).join(', ');
  const expr = rowExpression(table.columns);
  let after = [];
  let rows = 0;
  try {
    for (;;) {
      const where = after.length === 0 ? '' : `where (${pkTuple}) > (${pk.map((_, i) => `$${i + 1}`).join(', ')})`;
      const params = after.length === 0 ? [BATCH] : [...after, BATCH];
      const { rows: batch } = await client.query(
        `select ${expr} as row from ${qualified(table.schema, table.table)} ${where} order by ${orderBy} limit $${params.length}`,
        params
      );
      if (batch.length === 0) break;
      for (const item of batch) {
        await writeLine(stream, JSON.stringify(item.row));
        rows += 1;
      }
      after = pk.map((c) => batch[batch.length - 1].row[c]);
      if (batch.length < BATCH) break;
    }
  } finally {
    await new Promise((resolve) => stream.end(resolve));
  }
  const finalFile = key ? encryptFile(file, key) : file;
  const stat = fs.statSync(finalFile);
  return {
    file: path.relative(path.dirname(dir), finalFile),
    rows,
    sha256: sha256File(finalFile),
    sizeBytes: stat.size
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const url = typeof args.url === 'string' ? args.url : process.env.DATABASE_URL;
  if (!url) throw new Error('--url (or DATABASE_URL) is required');
  const baseOut = typeof args.out === 'string' ? args.out : path.join(process.env.BACKUP_DIR ?? 'backups', `resmart-${timestamp()}`);
  const outDir = path.resolve(baseOut);
  if (fs.existsSync(outDir) && fs.readdirSync(outDir).length > 0) {
    throw new Error(`output directory is not empty: ${outDir}`);
  }
  const migrationsDir =
    typeof args['migrations-dir'] === 'string' ? path.resolve(args['migrations-dir']) : DEFAULT_MIGRATIONS;
  const journal = readJournal(migrationsDir);
  const envKey = process.env.BACKUP_ENCRYPTION_KEY;
  const passphrase = typeof args.key === 'string' ? args.key : envKey && envKey.length > 0 ? envKey : null;
  const salt = passphrase ? crypto.randomBytes(16).toString('hex') : null;
  const key = passphrase ? deriveKey(passphrase, salt) : null;

  const dataDir = path.join(outDir, 'data');
  ensureDir(dataDir);

  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const { rows: version } = await client.query(`select current_setting('server_version') as v`);
    await client.query('begin isolation level repeatable read read only');
    const tables = await listTables(client);
    const exported = [];
    for (const table of tables) {
      const result = await exportTable(client, table, dataDir, key);
      exported.push({
        schema: table.schema,
        table: table.table,
        columns: table.columns,
        identityColumns: table.identityColumns,
        primaryKey: table.primaryKey,
        ...result
      });
    }
    await client.query('commit');

    const manifest = {
      format: FORMAT,
      createdAt: new Date().toISOString(),
      serverVersion: version[0].v,
      database: parseDbUrl(url).database,
      encryption: passphrase ? { algorithm: 'aes-256-gcm', kdf: 'scrypt(N=16384,r=8,p=1)', salt } : null,
      schemaFingerprint: schemaFingerprint(tables),
      migrations: { repositoryCount: journal.length, tags: journal.map((e) => e.tag) },
      tables: exported
    };
    manifest.totals = { tables: exported.length, rows: exported.reduce((sum, t) => sum + t.rows, 0) };
    manifest.integrity = manifestIntegrity(manifest);
    fs.writeFileSync(path.join(outDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    fs.writeFileSync(path.join(outDir, 'manifest.integrity.txt'), `${manifest.integrity}\n`);

    let removed = [];
    const pruneEnv = process.env.BACKUP_RETENTION_DAYS;
    const pruneDays = args.prune === undefined ? (pruneEnv ? Number(pruneEnv) : null) : Number(args.prune);
    if (pruneDays !== null && Number.isFinite(pruneDays) && pruneDays > 0) {
      removed = pruneBackups(outDir, pruneDays);
    }

    console.log(
      stableJson({
        ok: true,
        out: outDir,
        encrypted: Boolean(passphrase),
        tables: manifest.totals.tables,
        rows: manifest.totals.rows,
        integrity: manifest.integrity,
        pruned: removed
      })
    );
  } catch (error) {
    await client.query('rollback').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error(`backup failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
