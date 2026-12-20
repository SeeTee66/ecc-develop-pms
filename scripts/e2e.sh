#!/usr/bin/env bash
# Full E2E stack: embedded PostgreSQL → NestJS API → Next web → Playwright.
# Everything is synthetic and disposable. Ports are configurable via env.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PG_PORT="${E2E_PG_PORT:-55432}"
API_PORT="${E2E_API_PORT:-4400}"
WEB_PORT="${E2E_WEB_PORT:-3200}"

LOG_DIR="${TMPDIR:-/tmp}/resmart-e2e-logs"
mkdir -p "$LOG_DIR"

cleanup() {
  local code=$?
  for pid in "${WEB_PID:-}" "${API_PID:-}" "${DB_PID:-}"; do
    [ -n "$pid" ] && kill "$pid" 2>/dev/null || true
  done
  wait 2>/dev/null || true
  exit "$code"
}
trap cleanup EXIT INT TERM

echo "▶ build (api + web)"
pnpm --filter @resmart/api build >/dev/null
pnpm --filter @resmart/web build >/dev/null

echo "▶ database :$PG_PORT"
node "$ROOT/apps/api/scripts/e2e-db.mjs" >"$LOG_DIR/db.log" 2>&1 &
DB_PID=$!
for _ in $(seq 1 120); do
  grep -q '^READY' "$LOG_DIR/db.log" && break
  sleep 1
done
grep -q '^READY' "$LOG_DIR/db.log" || { echo "database failed to start"; tail -40 "$LOG_DIR/db.log"; exit 1; }

echo "▶ api :$API_PORT"
DATABASE_URL="postgres://resmart:e2e-pg-password@127.0.0.1:$PG_PORT/resmart" \
DATABASE_APP_URL="postgres://resmart_app:e2e-app-password@127.0.0.1:$PG_PORT/resmart" \
JWT_SECRET="e2e-secret-not-real" \
ALLOW_TENANT_BOOTSTRAP=true \
TENANT_BOOTSTRAP_RATE_LIMIT=off \
WEBHOOK_ALLOW_PRIVATE_TARGETS=true \
PORT="$API_PORT" \
node "$ROOT/apps/api/dist/main.js" >"$LOG_DIR/api.log" 2>&1 &
API_PID=$!

echo "▶ web :$WEB_PORT"
API_URL="http://127.0.0.1:$API_PORT" PORT="$WEB_PORT" \
pnpm --filter @resmart/web exec next start -p "$WEB_PORT" >"$LOG_DIR/web.log" 2>&1 &
WEB_PID=$!

echo "▶ waiting for api + web"
for _ in $(seq 1 120); do
  api_ok=0; web_ok=0
  curl -sf -o /dev/null "http://127.0.0.1:$API_PORT/me" && api_ok=1
  curl -sf -o /dev/null "http://127.0.0.1:$WEB_PORT/" && web_ok=1
  [ "$api_ok" = 1 ] && [ "$web_ok" = 1 ] && break
  sleep 1
done

echo "▶ playwright"
E2E_BASE_URL="http://127.0.0.1:$WEB_PORT" \
E2E_API_URL="http://127.0.0.1:$API_PORT" \
pnpm --filter @resmart/web exec playwright test "$@"
