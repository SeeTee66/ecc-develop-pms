-- Resmart PMS — public API keys and outgoing webhooks (T4.2, FR-25-04/05/06)
-- API keys are stored as SHA-256 hashes (the clear key is returned once).
-- Webhook signing secrets are stored encrypted (AES-256-GCM, key derived from
-- the deployment secret) because the sender must be able to sign with them.
-- Every delivery keeps its own retry state and log; replays create a new row
-- so the original attempt remains evidence.

create table api_keys (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  name text not null,
  prefix text not null,
  key_hash text not null,
  scopes text[] not null default '{}',
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);

create unique index api_keys_hash_uniq on api_keys (key_hash);
create index api_keys_tenant_idx on api_keys (tenant_id, revoked_at);

create table webhook_endpoints (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  url text not null,
  description text,
  secret_encrypted text not null,
  secret_hint text not null,
  events text[] not null,
  enabled boolean not null default true,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  rotated_at timestamptz,
  constraint webhook_endpoints_url_uniq unique (tenant_id, url)
);

create index webhook_endpoints_tenant_idx on webhook_endpoints (tenant_id, enabled);

create table webhook_deliveries (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  endpoint_id uuid not null references webhook_endpoints(id) on delete cascade,
  event_id bigint not null,
  event_type text not null,
  aggregate_id uuid not null,
  payload jsonb not null,
  status text not null check (status in ('pending', 'delivered', 'failed')),
  attempts integer not null default 0,
  max_attempts integer not null default 5,
  next_attempt_at timestamptz not null default now(),
  response_status integer,
  last_error text,
  replay_of uuid references webhook_deliveries(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  delivered_at timestamptz
);

-- A cause is delivered at most once per endpoint; a replay is a NEW row that
-- points at the original, so this unique index never blocks it.
create unique index webhook_deliveries_once on webhook_deliveries (endpoint_id, event_id)
  where replay_of is null;
create index webhook_deliveries_pending_idx on webhook_deliveries (tenant_id, status, next_attempt_at);
create index webhook_deliveries_endpoint_idx on webhook_deliveries (endpoint_id, created_at);

create table api_idempotency (
  tenant_id uuid not null references tenants(id) on delete cascade,
  key text not null,
  request_hash text not null,
  response_status integer,
  response jsonb,
  created_at timestamptz not null default now(),
  primary key (tenant_id, key)
);

create index api_idempotency_created_idx on api_idempotency (tenant_id, created_at);

alter table api_keys enable row level security;
alter table api_keys force row level security;
create policy tenant_isolation on api_keys using (
  current_setting('resmart.tenant_id', true) is not null
  and current_setting('resmart.tenant_id', true)::uuid = tenant_id
);

alter table webhook_endpoints enable row level security;
alter table webhook_endpoints force row level security;
create policy tenant_isolation on webhook_endpoints using (
  current_setting('resmart.tenant_id', true) is not null
  and current_setting('resmart.tenant_id', true)::uuid = tenant_id
);

alter table webhook_deliveries enable row level security;
alter table webhook_deliveries force row level security;
create policy tenant_isolation on webhook_deliveries using (
  current_setting('resmart.tenant_id', true) is not null
  and current_setting('resmart.tenant_id', true)::uuid = tenant_id
);

alter table api_idempotency enable row level security;
alter table api_idempotency force row level security;
create policy tenant_isolation on api_idempotency using (
  current_setting('resmart.tenant_id', true) is not null
  and current_setting('resmart.tenant_id', true)::uuid = tenant_id
);

grant select, insert, update on api_keys to resmart_app;
grant select, insert, update on webhook_endpoints to resmart_app;
grant select, insert, update on webhook_deliveries to resmart_app;
grant select, insert, update, delete on api_idempotency to resmart_app;
