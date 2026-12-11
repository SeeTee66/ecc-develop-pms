/**
 * X.1 — automated backup/restore and DR procedure (DEC-17).
 *
 * Exercises the real tools (scripts/pg-backup.mjs, scripts/pg-restore.mjs)
 * against the embedded PostgreSQL cluster: a backup is taken from a seeded
 * database, verified, tampered with, then restored into a fresh database and
 * compared row for row. The restore must recreate schema, data, identity
 * sequences and RLS exactly, so the restored cluster is a usable DR target.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DB_NAME, PG_PORT, SUPERUSER, startTestDatabase, stopTestDatabase } from './setup';

const API_DIR = path.resolve(__dirname, '../..');
const BACKUP = path.join(API_DIR, 'scripts/pg-backup.mjs');
const RESTORE = path.join(API_DIR, 'scripts/pg-restore.mjs');
const APP_PASSWORD = 'test-app-password';
const PASSWORD = 'test-password';

let admin: pg.Client;
let backupDir = '';
let encryptedDir = '';
let tmpRoot = '';

const T_A = '11111111-1111-4111-8111-111111111111';
const T_B = '22222222-2222-4222-8222-222222222222';
const ROOM_A = '33333333-3333-4333-8333-333333333333';
const ROOM_B = '44444444-4444-4444-8444-444444444444';
const RES_A = '55555555-5555-4555-8555-555555555555';
const RES_B = '66666666-6666-4666-8666-666666666666';
const STAY_A = '77777777-7777-4777-8777-777777777777';
const STAY_B = '88888888-8888-4888-8888-888888888888';
const USER_A = '99999999-9999-4999-8999-999999999999';
const USER_B = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const GUEST_A = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const FOLIO_A = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const FOLIO_B = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const ENDPOINT_A = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const RULE_A = 'ffffffff-ffff-4fff-8fff-ffffffffffff';

function connection(database: string, user = SUPERUSER, password = PASSWORD): pg.Client {
  return new pg.Client({ host: '127.0.0.1', port: PG_PORT, user, password, database });
}

function superuserUrl(database: string): string {
  return `postgres://${SUPERUSER}:${encodeURIComponent(PASSWORD)}@127.0.0.1:${PG_PORT}/${database}`;
}

function runBackup(out: string, extra: string[] = []): Record<string, unknown> {
  const stdout = execFileSync(process.execPath, [BACKUP, '--url', superuserUrl(DB_NAME), '--out', out, ...extra], {
    cwd: API_DIR,
    encoding: 'utf8'
  });
  return JSON.parse(stdout) as Record<string, unknown>;
}

function runRestore(args: string[]): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [RESTORE, ...args], { cwd: API_DIR, encoding: 'utf8' });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function listDirRecursive(dir: string): string[] {
  return fs.readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath ?? dir, entry.name));
}

beforeAll(async () => {
  await startTestDatabase();
  admin = connection(DB_NAME);
  await admin.connect();
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'resmart-backup-test-'));

  await admin.query('begin');
  await admin.query(
    `insert into tenants (id, name, slug, timezone, currency, business_date) values
       ($1, 'Hotel Alba', 'hotel-alba', 'Europe/Rome', 'EUR', '2026-03-14'),
       ($2, 'Hotel Bruno', 'hotel-bruno', 'Europe/Rome', 'EUR', '2026-03-14')`,
    [T_A, T_B]
  );
  await admin.query(
    `insert into users (id, tenant_id, email, name, role, password_hash) values
       ($1, $2, 'a@alba.test', 'Anna', 'admin', 'x'),
       ($3, $4, 'b@bruno.test', 'Bruno', 'reception', 'x')`,
    [USER_A, T_A, USER_B, T_B]
  );
  await admin.query(
    `insert into rooms (id, tenant_id, name, base_rate_minor) values
       ($1, $2, '101', 12000), ($3, $4, '201', 15000)`,
    [ROOM_A, T_A, ROOM_B, T_B]
  );
  await admin.query(
    `insert into guests (id, tenant_id, first_name, last_name, email, marketing_consent, consent_source, consent_at)
     values ($1, $2, 'Luca', 'Rossi', 'luca@example.test', true, 'reception', '2026-03-01T10:00:00Z')`,
    [GUEST_A, T_A]
  );
  await admin.query(
    `insert into reservations (id, tenant_id, room_id, guest_name, check_in, check_out, state, guest_id) values
       ($1, $2, $3, 'Luca Rossi', '2026-03-14', '2026-03-16', 'confirmed', $4),
       ($5, $6, $7, 'Marta Bianchi', '2026-03-14', '2026-03-15', 'confirmed', null)`,
    [RES_A, T_A, ROOM_A, GUEST_A, RES_B, T_B, ROOM_B]
  );
  await admin.query(
    `insert into stays (id, tenant_id, reservation_id, room_id, check_in, check_out, state, check_in_at) values
       ($1, $2, $3, $4, '2026-03-14', '2026-03-16', 'in_house', '2026-03-14T14:05:00Z'),
       ($5, $6, $7, $8, '2026-03-14', '2026-03-15', 'awaiting', null)`,
    [STAY_A, T_A, RES_A, ROOM_A, STAY_B, T_B, RES_B, ROOM_B]
  );
  await admin.query(
    `insert into folios (id, tenant_id, stay_id, reservation_id, currency) values
       ($1, $2, $3, $4, 'EUR'), ($5, $6, $7, $8, 'EUR')`,
    [FOLIO_A, T_A, STAY_A, RES_A, FOLIO_B, T_B, STAY_B, RES_B]
  );
  await admin.query(
    `insert into folio_movements (tenant_id, folio_id, movement_type, source, description, amount_minor, currency, stay_date, business_date)
     values ($1, $2, 'charge', 'room_night', 'Notte 14/03', 12000, 'EUR', '2026-03-14', '2026-03-14'),
            ($1, $2, 'payment', 'manual', 'Acconto', 5000, 'EUR', null, '2026-03-14')`,
    [T_A, FOLIO_A]
  );
  await admin.query(
    `insert into audit_log (id, tenant_id, entity_type, entity_id, action, at) overriding system value values
       (41, $1, 'reservation', $2, 'reservation.confirmed', '2026-03-01T09:00:00Z'),
       (42, $3, 'reservation', $4, 'reservation.confirmed', '2026-03-01T09:30:00Z')`,
    [T_A, RES_A, T_B, RES_B]
  );
  await admin.query(
    `insert into outbox (id, tenant_id, event_type, aggregate_id, version, payload) overriding system value values
       (11, $1, 'reservation.confirmed', $2, 1, '{"rooms":1,"dates":2}')`,
    [T_A, RES_A]
  );
  await admin.query(
    `insert into api_keys (tenant_id, name, prefix, key_hash, scopes, created_by)
     values ($1, 'channel', 'rsk_ab12', 'hash-1', '{reservations:read,rooms:read}', $2)`,
    [T_A, USER_A]
  );
  await admin.query(
    `insert into webhook_endpoints (id, tenant_id, url, secret_encrypted, secret_hint, events) values
       ($1, $2, 'https://hotel-alba.test/hooks', 'ciphertext', 'ab12', '{reservation.confirmed}')`,
    [ENDPOINT_A, T_A]
  );
  await admin.query(
    `insert into api_idempotency (tenant_id, key, request_hash, response_status, response) values
       ($1, 'idem-key-0001', 'sha256:abc', 201, '{"id":"55555555-5555-4555-8555-555555555555"}')`,
    [T_A]
  );
  await admin.query(
    `insert into automation_rules (id, tenant_id, name, event_type, task_type, title, created_by) values
       ($1, $2, 'Checkout → pulizia', 'stay.checked_out', 'cleaning', 'Pulizia dopo check-out', $3)`,
    [RULE_A, T_A, USER_A]
  );
  await admin.query(
    `insert into automation_settings (tenant_id, paused) values ($1, true)`,
    [T_B]
  );
  await admin.query('commit');
}, 180_000);

afterAll(async () => {
  await admin?.end().catch(() => undefined);
  await stopTestDatabase();
  if (tmpRoot) fs.rmSync(tmpRoot, { recursive: true, force: true });
});

describe('backup / restore (X.1)', () => {
  it('backs up every table inside one snapshot and signs the manifest', async () => {
    backupDir = path.join(tmpRoot, 'backup-plain');
    const summary = runBackup(backupDir);
    expect(summary.ok).toBe(true);
    expect(summary.rows).toBeGreaterThan(0);

    const manifest = JSON.parse(fs.readFileSync(path.join(backupDir, 'manifest.json'), 'utf8'));
    const { rows: live } = await admin.query(
      `select count(*)::int as n from information_schema.tables
        where table_type = 'BASE TABLE' and table_schema not in ('pg_catalog', 'information_schema', 'drizzle')`
    );
    expect(manifest.tables).toHaveLength(live[0].n);
    expect(manifest.tables.map((t: { table: string }) => t.table)).toEqual(
      expect.arrayContaining(['audit_log', 'api_idempotency', 'webhook_endpoints', 'tenants'])
    );
    const audit = manifest.tables.find((t: { table: string }) => t.table === 'audit_log');
    expect(audit.rows).toBe(2);
    expect(manifest.totals.rows).toBeGreaterThanOrEqual(17);
    expect(manifest.schemaFingerprint).toMatch(/^[a-f0-9]{64}$/);
    for (const table of manifest.tables) {
      expect(fs.existsSync(path.join(backupDir, table.file))).toBe(true);
      expect(table.sha256).toMatch(/^[a-f0-9]{64}$/);
    }
  }, 120_000);

  it('verifies the backup and detects a tampered data file', () => {
    const ok = runRestore(['--dir', backupDir, '--verify-only']);
    expect(ok.status).toBe(0);
    expect(JSON.parse(ok.stdout).verified).toBe(true);

    const tampered = path.join(tmpRoot, 'backup-tampered');
    fs.cpSync(backupDir, tampered, { recursive: true });
    const target = listDirRecursive(path.join(tampered, 'data')).find((f) => f.endsWith('reservations.jsonl'));
    expect(target).toBeTruthy();
    fs.appendFileSync(target as string, '{"id":"deadbeef"}\n');

    const bad = runRestore(['--dir', tampered, '--verify-only']);
    expect(bad.status).not.toBe(0);
    expect(bad.stderr).toMatch(/checksum mismatch/);
  });

  it('encrypts data files and refuses verification without the key', () => {
    encryptedDir = path.join(tmpRoot, 'backup-encrypted');
    runBackup(encryptedDir, ['--key', 'correct horse battery staple']);
    const manifest = JSON.parse(fs.readFileSync(path.join(encryptedDir, 'manifest.json'), 'utf8'));
    expect(manifest.encryption.algorithm).toBe('aes-256-gcm');
    for (const table of manifest.tables) expect(table.file.endsWith('.enc')).toBe(true);

    const withoutKey = runRestore(['--dir', encryptedDir, '--verify-only']);
    expect(withoutKey.status).not.toBe(0);
    expect(withoutKey.stderr).toMatch(/encrypted/);

    const withKey = runRestore(['--dir', encryptedDir, '--verify-only', '--key', 'correct horse battery staple']);
    expect(withKey.status).toBe(0);
  });

  it('restores into an empty database and matches the source row for row', async () => {
    const restoreDb = 'resmart_restore';
    const creator = connection('postgres');
    await creator.connect();
    await creator.query(`drop database if exists ${restoreDb}`);
    await creator.query(`create database ${restoreDb}`);
    await creator.end();

    const result = runRestore(['--dir', backupDir, '--url', superuserUrl(restoreDb)]);
    expect(result.status, result.stderr).toBe(0);
    const summary = JSON.parse(result.stdout);
    expect(summary.restored).toBe(true);
    expect(summary.migrationsApplied).toBeGreaterThan(0);

    const target = connection(restoreDb);
    await target.connect();
    try {
      const manifest = JSON.parse(fs.readFileSync(path.join(backupDir, 'manifest.json'), 'utf8'));
      for (const table of manifest.tables) {
        const { rows } = await target.query(`select count(*)::int as n from "${table.schema}"."${table.table}"`);
        expect(rows[0].n, `${table.schema}.${table.table}`).toBe(table.rows);
      }

      const keyTables: Array<[string, string]> = [
        ['reservations', 'id'],
        ['stays', 'id'],
        ['folio_movements', 'created_at, id'],
        ['audit_log', 'id'],
        ['outbox', 'id'],
        ['webhook_endpoints', 'id'],
        ['api_idempotency', 'tenant_id, key'],
        ['automation_settings', 'tenant_id']
      ];
      for (const [table, order] of keyTables) {
        const source = await admin.query(`select to_jsonb(t) as r from ${table} t order by ${order}`);
        const restored = await target.query(`select to_jsonb(t) as r from ${table} t order by ${order}`);
        expect(restored.rows, table).toEqual(source.rows);
      }

      const journals = await target.query('select count(*)::int as n from drizzle.__drizzle_migrations');
      const journalFile = JSON.parse(
        fs.readFileSync(path.join(API_DIR, 'drizzle/meta/_journal.json'), 'utf8')
      );
      expect(journals.rows[0].n).toBe(journalFile.entries.length);

      // Identity sequence continues after the restored ids (audit_log max = 42).
      const { rows: next } = await target.query(
        `insert into audit_log (tenant_id, entity_type, entity_id, action)
         values ($1, 'room', $2, 'room.updated') returning id`,
        [T_A, ROOM_A]
      );
      expect(Number(next[0].id)).toBeGreaterThan(42);

      // Foreign keys are still enforced after the restore.
      await expect(
        target.query(
          `insert into reservations (tenant_id, room_id, guest_name, check_in, check_out)
           values ($1, '00000000-0000-4000-8000-000000000000', 'Ghost', '2027-01-01', '2027-01-02')`,
          [T_A]
        )
      ).rejects.toThrow(/foreign key/i);

      // RLS is intact: fail-closed without the GUC, tenant-scoped with it.
      const app = connection(restoreDb, 'resmart_app', APP_PASSWORD);
      await app.connect();
      try {
        const none = await app.query('select count(*)::int as n from rooms');
        expect(none.rows[0].n).toBe(0);
        await app.query('begin');
        await app.query(`select set_config('resmart.tenant_id', $1, true)`, [T_A]);
        const onlyA = await app.query('select tenant_id::text as t from rooms');
        expect(onlyA.rows).toHaveLength(1);
        expect(onlyA.rows[0].t).toBe(T_A);
        await app.query('rollback');
      } finally {
        await app.end();
      }

      // Restore refuses a non-empty target unless forced.
      const again = runRestore(['--dir', backupDir, '--url', superuserUrl(restoreDb)]);
      expect(again.status).not.toBe(0);
      expect(again.stderr).toMatch(/empty database/);
    } finally {
      await target.end();
    }
  }, 180_000);
});
