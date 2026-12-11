/**
 * Shared primitives for the RESMART logical backup/restore tools (X.1).
 *
 * The format is deliberately database-level, not pg_dump-specific: every table
 * is exported as one JSON line per row *rendered by PostgreSQL* (jsonb_build_object),
 * so dates, timestamps, uuids, arrays, jsonb and bigints keep the server's own
 * text form and no JavaScript type conversion can shift a date across a timezone.
 *
 * Backups may be encrypted with AES-256-GCM using a passphrase (scrypt KDF);
 * each data file carries its own IV, the manifest carries the salt and the
 * SHA-256 of every file so tampering or truncation is detected before a restore
 * touches the target database.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const FORMAT = 'resmart-pg-backup/1';
export const MANIFEST_FILE = 'manifest.json';
const MAGIC = Buffer.from('RSMPGB1', 'ascii');
const KDF = { name: 'scrypt', N: 16384, r: 8, p: 1 };

export function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) throw new Error(`unexpected argument: ${token}`);
    const body = token.slice(2);
    const eq = body.indexOf('=');
    if (eq >= 0) {
      args[body.slice(0, eq)] = body.slice(eq + 1);
      continue;
    }
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) {
      args[body] = true;
      continue;
    }
    args[body] = next;
    i += 1;
  }
  return args;
}

export function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const keys = Object.keys(value).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${stableJson(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export function sha256Buffer(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

export function sha256File(file) {
  return sha256Buffer(fs.readFileSync(file));
}

export function quoteIdent(name) {
  return `"${String(name).replace(/"/g, '""')}"`;
}

export function qualified(schema, table) {
  return `${quoteIdent(schema)}.${quoteIdent(table)}`;
}

/**
 * Fingerprint of the table/column shape a backup was taken from. Compared with
 * the live schema after restore: a backup from an older code revision must be
 * upgraded first instead of being loaded into a mismatched schema.
 */
export function schemaFingerprint(tables) {
  const lines = tables
    .map((t) => `${t.schema}.${t.table}(${t.columns.map((c) => c.name).join(',')})`)
    .sort();
  return sha256Buffer(Buffer.from(lines.join(';'), 'utf8'));
}

export function manifestIntegrity(manifest) {
  return sha256Buffer(
    Buffer.from(
      stableJson({
        format: manifest.format,
        createdAt: manifest.createdAt,
        serverVersion: manifest.serverVersion,
        database: manifest.database,
        tables: manifest.tables,
        migrations: manifest.migrations,
        schemaFingerprint: manifest.schemaFingerprint,
        encryption: manifest.encryption
          ? { algorithm: manifest.encryption.algorithm, kdf: manifest.encryption.kdf, salt: manifest.encryption.salt }
          : null
      }),
      'utf8'
    )
  );
}

export function deriveKey(passphrase, saltHex) {
  return crypto.scryptSync(passphrase, Buffer.from(saltHex, 'hex'), 32, {
    N: KDF.N,
    r: KDF.r,
    p: KDF.p,
    maxmem: 64 * 1024 * 1024
  });
}

/** Encrypt `plainFile` in place to `<plainFile>.enc`; the plaintext is removed. */
export function encryptFile(plainFile, key) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = fs.readFileSync(plainFile);
  const sealed = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  const out = `${plainFile}.enc`;
  fs.writeFileSync(out, Buffer.concat([MAGIC, iv, tag, sealed]));
  fs.unlinkSync(plainFile);
  return out;
}

/** Decrypt a `.enc` data file into memory (restore path). */
export function decryptFile(encFile, key) {
  const raw = fs.readFileSync(encFile);
  const header = MAGIC.length + 12 + 16;
  if (raw.length < header || !raw.subarray(0, MAGIC.length).equals(MAGIC)) {
    throw new Error(`${encFile}: not a RESMART encrypted backup file`);
  }
  const iv = raw.subarray(MAGIC.length, MAGIC.length + 12);
  const tag = raw.subarray(MAGIC.length + 12, header);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(raw.subarray(header)), decipher.final()]);
}

export function readManifest(dir) {
  const file = path.join(dir, MANIFEST_FILE);
  if (!fs.existsSync(file)) throw new Error(`manifest not found: ${file}`);
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

/** Verify manifest integrity and every data file checksum. Throws on any mismatch. */
export function verifyBackup(manifest, dir, key) {
  if (manifest.format !== FORMAT) throw new Error(`unsupported backup format: ${manifest.format}`);
  const expected = manifestIntegrity(manifest);
  if (manifest.integrity !== expected) {
    throw new Error('backup manifest integrity check failed (manifest altered or incomplete)');
  }
  for (const table of manifest.tables) {
    const file = path.join(dir, table.file);
    if (!fs.existsSync(file)) throw new Error(`missing data file: ${table.file}`);
    if (table.sha256 !== sha256File(file)) throw new Error(`checksum mismatch: ${table.file}`);
    if (manifest.encryption && !key) throw new Error('backup is encrypted: a decryption key is required');
  }
  return true;
}

export function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

/** All tenant-scoped base tables, their writable columns, identity columns and PK. */
export async function listTables(client) {
  const { rows } = await client.query(
    `select t.table_schema as schema, t.table_name as table
       from information_schema.tables t
      where t.table_type = 'BASE TABLE'
        and t.table_schema not in ('pg_catalog', 'information_schema', 'drizzle')
      order by t.table_schema, t.table_name`
  );
  const tables = [];
  for (const row of rows) {
    const { rows: cols } = await client.query(
      `select column_name as name,
              data_type as type,
              is_identity as identity,
              is_generated as generated
         from information_schema.columns
        where table_schema = $1 and table_name = $2
        order by ordinal_position`,
      [row.schema, row.table]
    );
    const columns = cols
      .filter((c) => c.generated === 'NEVER')
      .map((c) => ({ name: c.name, type: c.type }));
    const { rows: pk } = await client.query(
      `select a.attname as name
         from pg_index i
         join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
        where i.indrelid = $1::regclass and i.indisprimary
        order by array_position(i.indkey, a.attnum)`,
      [qualified(row.schema, row.table)]
    );
    if (pk.length === 0) throw new Error(`table ${row.schema}.${row.table} has no primary key: cannot back up`);
    tables.push({
      schema: row.schema,
      table: row.table,
      columns,
      identityColumns: cols.filter((c) => c.identity === 'YES').map((c) => c.name),
      primaryKey: pk.map((c) => c.name)
    });
  }
  return tables;
}

/**
 * Table load order for a restore: parents before children, so foreign keys stay
 * enforced during the load (a corrupt backup fails loudly instead of loading).
 */
export async function dependencyOrder(client, tables) {
  const { rows } = await client.query(
    `select ns.nspname as child_schema, child.relname as child_table,
            pns.nspname as parent_schema, parent.relname as parent_table
       from pg_constraint c
       join pg_class child on child.oid = c.conrelid
       join pg_namespace ns on ns.oid = child.relnamespace
       join pg_class parent on parent.oid = c.confrelid
       join pg_namespace pns on pns.oid = parent.relnamespace
      where c.contype = 'f'`
  );
  const known = new Set(tables.map((t) => `${t.schema}.${t.table}`));
  const edges = new Map(tables.map((t) => [`${t.schema}.${t.table}`, new Set()]));
  const children = new Map(tables.map((t) => [`${t.schema}.${t.table}`, new Set()]));
  for (const row of rows) {
    const child = `${row.child_schema}.${row.child_table}`;
    const parent = `${row.parent_schema}.${row.parent_table}`;
    if (!known.has(child) || !known.has(parent) || child === parent) continue;
    edges.get(child).add(parent);
    children.get(parent).add(child);
  }
  const ordered = [];
  const ready = tables.filter((t) => edges.get(`${t.schema}.${t.table}`).size === 0);
  while (ready.length > 0) {
    const next = ready.shift();
    ordered.push(next);
    const id = `${next.schema}.${next.table}`;
    for (const child of children.get(id)) {
      edges.get(child).delete(id);
      if (edges.get(child).size === 0) ready.push(tables.find((t) => `${t.schema}.${t.table}` === child));
    }
  }
  if (ordered.length !== tables.length) {
    throw new Error('foreign-key cycle between tables: restore order cannot be derived automatically');
  }
  return ordered;
}

/** Remove backups older than `days` from the parent directory. Returns removed paths. */
export function pruneBackups(currentDir, days, prefix = 'resmart-') {
  const parent = path.dirname(currentDir);
  const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
  const removed = [];
  for (const entry of fs.readdirSync(parent)) {
    if (!entry.startsWith(prefix)) continue;
    const full = path.join(parent, entry);
    if (path.resolve(full) === path.resolve(currentDir)) continue;
    const stat = fs.statSync(full);
    if (stat.isDirectory() && stat.mtimeMs < cutoff) {
      fs.rmSync(full, { recursive: true, force: true });
      removed.push(full);
    }
  }
  return removed;
}

/** Migration journal of the repository, ordered. */
export function readJournal(migrationsDir) {
  const file = path.join(migrationsDir, 'meta', '_journal.json');
  const journal = JSON.parse(fs.readFileSync(file, 'utf8'));
  return [...journal.entries].sort((a, b) => a.idx - b.idx);
}

export function parseDbUrl(url) {
  const parsed = new URL(url);
  return {
    host: parsed.hostname,
    port: parsed.port,
    database: parsed.pathname.replace(/^\//, ''),
    user: decodeURIComponent(parsed.username)
  };
}

export function describeError(error) {
  return error instanceof Error ? error.message : String(error);
}
