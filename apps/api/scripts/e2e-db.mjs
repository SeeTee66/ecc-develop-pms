/**
 * E2E database for the Playwright stack (and for CI).
 *
 * Starts a throwaway PostgreSQL on E2E_PG_PORT, creates the app role, applies the
 * repository migrations, prints "READY" and stays alive until SIGINT/SIGTERM.
 * Synthetic data only; nothing here touches a real database.
 */
import EmbeddedPostgres from 'embedded-postgres';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';

const PORT = Number(process.env.E2E_PG_PORT ?? 55432);
const USER = 'resmart';
const PASSWORD = 'e2e-pg-password';
const APP_USER = 'resmart_app';
const APP_PASSWORD = 'e2e-app-password';
const DB = 'resmart';
const MIGRATIONS = path.resolve(import.meta.dirname, '../drizzle');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'resmart-e2e-pg-'));
const instance = new EmbeddedPostgres({
  databaseDir: dataDir,
  user: USER,
  password: PASSWORD,
  port: PORT,
  persistent: false,
  autoRehydrateSymlinks: true
});

async function main() {
  await instance.initialise();
  await instance.start();
  await instance.createDatabase(DB);

  const admin = new pg.Client({ host: '127.0.0.1', port: PORT, user: USER, password: PASSWORD, database: DB });
  await admin.connect();
  await admin.query(`create role ${APP_USER} login password '${APP_PASSWORD}'`);
  for (const file of fs.readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort()) {
    await admin.query(fs.readFileSync(path.join(MIGRATIONS, file), 'utf8'));
  }
  await admin.end();

  console.log(`READY port=${PORT} superuser=${USER} app=${APP_USER}`);
}

async function shutdown(signal) {
  console.log(`stopping (${signal})`);
  try {
    await instance.stop();
  } finally {
    process.exit(0);
  }
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
