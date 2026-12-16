-- Resmart PMS — Google Hotel Prices pull feed (T2.2d)
-- One token per property: Google (or any metasearch partner implementing the same
-- pull contract) fetches availability+prices from us. The Hotel ID is the one
-- assigned in Hotel Center and must match the Hotel List Feed.

create table google_feeds (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  property_id text not null check (property_id ~ '^[A-Za-z0-9._-]{1,64}$'),
  label text not null,
  token_hash text not null unique,
  last_fetched_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid references users(id) on delete set null,
  unique (tenant_id, property_id)
);

alter table google_feeds enable row level security;
-- No FORCE: the public pull resolves a token before any tenant context exists.
create policy tenant_isolation on google_feeds using (
  current_setting('resmart.tenant_id', true) is not null
  and current_setting('resmart.tenant_id', true)::uuid = tenant_id
);

grant select, insert, update, delete on google_feeds to resmart_app;
