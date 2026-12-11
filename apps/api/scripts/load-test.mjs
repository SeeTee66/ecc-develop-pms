#!/usr/bin/env node
/**
 * Load probe for NFR calibration (X.3, NFR-06/07).
 *
 *   node apps/api/scripts/load-test.mjs --url http://127.0.0.1:4401 \
 *     --email bench@resmart.test --password bench-password-1 --concurrency 10 --duration 15
 *
 * Logs in, then keeps `concurrency` workers issuing authenticated reads across
 * rooms, reservations, availability, planning and analytics for `duration`
 * seconds. Reports p50/p95/p99/max per endpoint and the error rate. It does NOT
 * assert an SLO: NFR targets are proposals until the Product Owner approves a
 * load profile (DEC-09). Results are only comparable with the same seed,
 * hardware, concurrency and duration — write them down with the run.
 */
import { parseArgs } from './pg-backup-lib.mjs';

const args = parseArgs(process.argv.slice(2));
const base = typeof args.url === 'string' ? args.url : 'http://127.0.0.1:4000';
const email = typeof args.email === 'string' ? args.email : 'bench@resmart.test';
const password = typeof args.password === 'string' ? args.password : 'bench-password-1';
const concurrency = Number(args.concurrency ?? 10);
const durationSec = Number(args.duration ?? 15);

const PATHS = [
  ['rooms', '/rooms'],
  ['reservations', '/reservations'],
  ['availability', '/availability?from=2026-02-01&to=2026-02-07'],
  ['planning', '/planning?from=2026-02-01&to=2026-02-15'],
  ['analytics', '/analytics/kpis?from=2026-01-01&to=2026-02-01']
];

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[index];
}

async function login() {
  const res = await fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password })
  });
  if (!res.ok) throw new Error(`login failed: HTTP ${res.status}`);
  const body = await res.json();
  return body.token;
}

async function main() {
  const token = await login();
  const samples = new Map(PATHS.map(([name]) => [name, []]));
  const failures = new Map(PATHS.map(([name]) => [name, 0]));
  const started = Date.now();
  const deadline = started + durationSec * 1000;
  let requests = 0;

  async function worker(workerId) {
    let index = workerId;
    while (Date.now() < deadline) {
      const [name, path] = PATHS[index % PATHS.length];
      index += 1;
      const t0 = performance.now();
      try {
        const res = await fetch(`${base}${path}`, { headers: { authorization: `Bearer ${token}` } });
        const elapsed = performance.now() - t0;
        if (!res.ok) failures.set(name, (failures.get(name) ?? 0) + 1);
        else samples.get(name).push(elapsed);
        await res.arrayBuffer();
      } catch {
        failures.set(name, (failures.get(name) ?? 0) + 1);
      }
      requests += 1;
    }
  }

  await Promise.all(Array.from({ length: concurrency }, (_, i) => worker(i)));
  const wallMs = Date.now() - started;

  const report = { base, concurrency, durationSec, requests, wallMs, endpoints: {} };
  let all = [];
  for (const [name] of PATHS) {
    const values = samples.get(name).sort((a, b) => a - b);
    all = all.concat(values);
    report.endpoints[name] = {
      samples: values.length,
      failures: failures.get(name),
      p50: Number(percentile(values, 50).toFixed(1)),
      p95: Number(percentile(values, 95).toFixed(1)),
      p99: Number(percentile(values, 99).toFixed(1)),
      max: Number((values[values.length - 1] ?? 0).toFixed(1)),
      rps: Number((values.length / (wallMs / 1000)).toFixed(2))
    };
  }
  all.sort((a, b) => a - b);
  report.overall = {
    samples: all.length,
    failures: [...failures.values()].reduce((a, b) => a + b, 0),
    p50: Number(percentile(all, 50).toFixed(1)),
    p95: Number(percentile(all, 95).toFixed(1)),
    p99: Number(percentile(all, 99).toFixed(1)),
    rps: Number((all.length / (wallMs / 1000)).toFixed(2))
  };
  console.log(JSON.stringify(report, null, 2));
}

main().catch((error) => {
  console.error(`load test failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
