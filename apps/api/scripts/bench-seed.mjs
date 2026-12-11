#!/usr/bin/env node
/**
 * Synthetic benchmark dataset (X.3, NFR-06/07). Direct SQL on a disposable
 * database: one tenant with `--rooms` rooms, two reservations per room, stays,
 * folios and `--movements-per-folio` manual movements. No real data, no provider.
 *
 *   node apps/api/scripts/bench-seed.mjs --url "$DATABASE_URL" --rooms 300 --movements-per-folio 40
 */
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import pg from 'pg';
import { parseArgs } from './pg-backup-lib.mjs';

const args = parseArgs(process.argv.slice(2));
const url = typeof args.url === 'string' ? args.url : process.env.DATABASE_URL;
if (!url) throw new Error('--url (or DATABASE_URL) is required');
const rooms = Number(args.rooms ?? 300);
const movements = Number(args['movements-per-folio'] ?? 40);
const email = typeof args.email === 'string' ? args.email : 'bench@resmart.test';
const password = typeof args.password === 'string' ? args.password : 'bench-password-1';
const tenantId = crypto.randomUUID();

const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  await client.query('begin');
  await client.query(
    `insert into tenants (id, name, slug, timezone, currency, business_date)
     values ($1, 'Benchmark Hotel', $2, 'Europe/Rome', 'EUR', '2026-01-01')`,
    [tenantId, `bench-${tenantId.slice(0, 8)}`]
  );
  const hash = await bcrypt.hash(password, 10);
  await client.query(
    `insert into users (tenant_id, email, name, role, password_hash) values ($1, $2, 'Bench Admin', 'admin', $3)`,
    [tenantId, email, hash]
  );
  await client.query(
    `insert into rooms (tenant_id, name, base_rate_minor)
     select $1, 'Room ' || lpad(i::text, 4, '0'), 10000 + (i % 20) * 500
       from generate_series(1, $2) i`,
    [tenantId, rooms]
  );
  await client.query(
    `insert into reservations (tenant_id, room_id, guest_name, check_in, check_out, state)
     select $1, r.id, 'Guest ' || r.name,
            date '2026-01-01' + ((row_number() over (order by r.id) * 40 + k * 7) % 300)::int,
            date '2026-01-01' + ((row_number() over (order by r.id) * 40 + k * 7) % 300)::int + 5,
            'confirmed'
       from rooms r cross join generate_series(1, 2) k where r.tenant_id = $1`,
    [tenantId]
  );
  await client.query(
    `insert into stays (tenant_id, reservation_id, room_id, check_in, check_out, state)
     select $1, res.id, res.room_id, res.check_in, res.check_out,
            case when row_number() over (order by res.id) % 2 = 0 then 'finished' else 'awaiting' end
       from reservations res where res.tenant_id = $1`,
    [tenantId]
  );
  await client.query(
    `insert into folios (tenant_id, stay_id, reservation_id, currency)
     select $1, s.id, s.reservation_id, 'EUR' from stays s where s.tenant_id = $1`,
    [tenantId]
  );
  await client.query(
    `insert into folio_movements (tenant_id, folio_id, movement_type, source, description, amount_minor, currency, stay_date, business_date)
     select $1, f.id, 'charge', 'manual', 'Bench movement ' || g, 100 + g, 'EUR', date '2026-01-01', date '2026-01-15'
       from folios f cross join generate_series(1, $2) g where f.tenant_id = $1`,
    [tenantId, movements]
  );
  await client.query('commit');
  const counts = await client.query(
    `select (select count(*) from rooms) as rooms,
            (select count(*) from reservations) as reservations,
            (select count(*) from folio_movements) as movements`
  );
  console.log(JSON.stringify({ ok: true, tenantId, email, password, counts: counts.rows[0] }));
} catch (error) {
  await client.query('rollback').catch(() => undefined);
  console.error(`seed failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
} finally {
  await client.end();
}
