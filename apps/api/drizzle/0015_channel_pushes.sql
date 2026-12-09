-- Resmart PMS — channel manager outbound ARI (T2.2, DEC-03b)
-- One row per room per night: what we told the channel and what it answered.
-- The log is the audit trail of distribution; nothing is deleted.

create table channel_pushes (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  room_id uuid not null references rooms(id) on delete cascade,
  provider text not null check (provider in ('siteminder_sandbox', 'siteminder')),
  stay_date date not null,
  available boolean not null,
  rate_minor integer check (rate_minor is null or rate_minor > 0),
  currency char(3),
  status text not null check (status in ('accepted', 'rejected')),
  provider_ref text,
  error text,
  pushed_at timestamptz not null default now()
);

create index channel_pushes_lookup_idx on channel_pushes (tenant_id, stay_date);
create index channel_pushes_room_idx on channel_pushes (room_id, stay_date);

alter table channel_pushes enable row level security;
alter table channel_pushes force row level security;
create policy tenant_isolation on channel_pushes using (
  current_setting('resmart.tenant_id', true) is not null
  and current_setting('resmart.tenant_id', true)::uuid = tenant_id
);

grant select, insert on channel_pushes to resmart_app;
