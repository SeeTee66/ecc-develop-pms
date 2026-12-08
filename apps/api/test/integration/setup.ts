import EmbeddedPostgres from 'embedded-postgres';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';

/**
 * Port of the embedded test cluster. Starts as a preference; `startTestDatabase`
 * reassigns it to a dynamically-allocated free port. Dynamic allocation is what
 * makes crashed runs harmless: an orphaned postmaster from a previous run keeps
 * ITS port, never the new run's.
 */
export let PG_PORT = 54329;
export const SUPERUSER = 'resmart';
export const APP_USER = 'resmart_app';
export const DB_NAME = 'resmart';

let pgInstance: EmbeddedPostgres | null = null;
let adminClient: pg.Client | null = null;

/** Ask the OS for a free TCP port on loopback (bind :0, read it back). */
function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close(() => reject(new Error('could not determine a free port')));
        return;
      }
      server.close(() => resolve(address.port));
    });
  });
}

export interface TestDatabaseOptions {
  /**
   * Apply the drizzle SQL files as raw statements after the app role exists
   * (default, the deploy path). Tests that need to exercise the OFFICIAL
   * drizzle migrator instead (e.g. the QA-25 round-trip) pass `{ applyMigrations: false }`
   * and run `migrate()` themselves.
   */
  applyMigrations?: boolean;
}

export async function startTestDatabase(options: TestDatabaseOptions = {}): Promise<void> {
  if (pgInstance) return;

  PG_PORT = await findFreePort();

  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'resmart-pg-'));
  pgInstance = new EmbeddedPostgres({
    databaseDir: dataDir,
    user: SUPERUSER,
    password: 'test-password',
    port: PG_PORT,
    persistent: false,
    autoRehydrateSymlinks: true
  });

  await pgInstance.initialise(); // initdb (downloads nothing; binaries come from the platform package)
  await pgInstance.start();

  // Best-effort cleanup if this process dies before afterAll runs (worker
  // crash, SIGTERM): signal the postmaster directly so it cannot orphan.
  // Postgres writes its own PID to <dataDir>/postmaster.pid; SIGINT = fast
  // shutdown (abandons client sessions, unlike SIGTERM's smart mode).
  process.on('exit', () => {
    try {
      const pidFile = path.join(dataDir, 'postmaster.pid');
      if (fs.existsSync(pidFile)) {
        const pid = Number.parseInt(fs.readFileSync(pidFile, 'utf8').split('\n')[0] ?? '', 10);
        if (Number.isFinite(pid) && pid > 0) process.kill(pid, 'SIGINT');
      }
    } catch {
      /* best effort */
    }
  });

  await pgInstance.createDatabase(DB_NAME);

  // Superuser client: apply migrations + create the app role.
  adminClient = new pg.Client({ host: '127.0.0.1', port: PG_PORT, user: SUPERUSER, password: 'test-password', database: DB_NAME });
  await adminClient.connect();

  // App role must exist BEFORE migrations: 0002 grants privileges to it.
  await adminClient.query(`CREATE ROLE ${APP_USER} LOGIN PASSWORD 'test-app-password'`);

  // Apply generated drizzle migrations in order (skip when the test applies
  // them via the official migrator: `migrate()` handles the tracking table).
  if (options.applyMigrations ?? true) {
    const migrationsDir = path.resolve(__dirname, '../../drizzle');
    const sqlFiles = fs.readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort();
    for (const file of sqlFiles) {
      const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
      await adminClient.query(sql);
    }
  }

  // Wire the app to this cluster.
  process.env.DATABASE_URL = `postgres://${SUPERUSER}:test-password@127.0.0.1:${PG_PORT}/${DB_NAME}`;
  process.env.DATABASE_APP_URL = `postgres://${APP_USER}:test-app-password@127.0.0.1:${PG_PORT}/${DB_NAME}`;
  process.env.JWT_SECRET = 'test-secret';
  process.env.ALLOW_TENANT_BOOTSTRAP = 'true';
}

export async function stopTestDatabase(): Promise<void> {
  if (adminClient) await adminClient.end().catch(() => undefined);
  adminClient = null;
  if (pgInstance) {
    await pgInstance.stop();
    pgInstance = null;
  }
}

/** Run a SQL statement as the superuser (test-only helper). */
export async function runAsSuperuser(sql: string): Promise<pg.QueryResult> {
  if (!adminClient) throw new Error('test database is not running');
  return adminClient.query(sql);
}

/** Run a SQL statement as the app role (what the API uses). */
export async function runAsApp(sql: string): Promise<pg.QueryResult> {
  const client = new pg.Client({ host: '127.0.0.1', port: PG_PORT, user: APP_USER, password: 'test-app-password', database: DB_NAME });
  await client.connect();
  try {
    return await client.query(sql);
  } finally {
    await client.end();
  }
}

/**
 * Run SQL as the app role inside a transaction that carries the tenant GUC,
 * exactly like `TenantDb.withTenant` does in production. `tenantId = null`
 * simulates a request where the GUC is missing (RLS must fail closed).
 */
export async function runAsAppWithTenant(
  sql: string,
  tenantId: string | null
): Promise<pg.QueryResult> {
  const client = new pg.Client({ host: '127.0.0.1', port: PG_PORT, user: APP_USER, password: 'test-app-password', database: DB_NAME });
  await client.connect();
  try {
    await client.query('begin');
    if (tenantId !== null) {
      await client.query(`select set_config('resmart.tenant_id', $1, true)`, [tenantId]);
    }
    const result = await client.query(sql);
    await client.query('commit');
    return result;
  } catch (error) {
    await client.query('rollback').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export function drizzleMigrationsDir(): string {
  return path.resolve(__dirname, '../../drizzle');
}

/** Ensure migrations exist (generate if the drizzle/ dir is empty). */
export function ensureMigrationsGenerated(): void {
  const dir = drizzleMigrationsDir();
  fs.mkdirSync(dir, { recursive: true });
  const existing = fs.readdirSync(dir).filter((f) => f.endsWith('.sql'));
  if (existing.length === 0) {
    execFileSync('pnpm', ['exec', 'drizzle-kit', 'generate'], { cwd: path.resolve(__dirname, '../..'), stdio: 'inherit' });
  }
}
