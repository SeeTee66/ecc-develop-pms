-- Resmart PMS — iCal availability feeds (T2.2b)
-- Two flows, one table:
--   * export: a per-room token the PMS exposes as .ics so OTAs/portals can pull
--     our closed nights (reservations + blocks);
--   * import: an OTA/portal .ics we pull and materialise as room_date_blocks.
-- Tokens are stored hashed (SHA-256), like invite and consent codes.

create table ical_feeds (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  room_id uuid references rooms(id) on delete cascade,
  kind text not null check (kind in ('import', 'export')),
  label text not null,
  -- import only
  url text,
  -- export only: hash of the public token, never the token itself
  token_hash text unique,
  last_synced_at timestamptz,
  last_status text check (last_status in ('ok', 'error')),
  last_error text,
  created_at timestamptz not null default now(),
  created_by uuid references users(id) on delete set null,
  constraint ical_feeds_import_shape check (
    (kind = 'import' and url is not null and token_hash is null)
    or (kind = 'export' and url is null and token_hash is not null)
  )
);

create index ical_feeds_tenant_idx on ical_feeds (tenant_id, kind);
create unique index ical_feeds_import_unique on ical_feeds (tenant_id, room_id, url) where kind = 'import';

-- One row per imported event: lets a re-sync update a moved block and release a
-- cancelled one, instead of piling up duplicates.
create table ical_events (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  feed_id uuid not null references ical_feeds(id) on delete cascade,
  uid text not null,
  date_from date not null,
  date_to date not null,
  summary text not null default '',
  block_id uuid references room_date_blocks(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (feed_id, uid)
);

create index ical_events_feed_idx on ical_events (feed_id);

alter table ical_feeds enable row level security;
-- No FORCE here: the public .ics route resolves a token before any tenant context
-- exists, and that lookup runs on the owning pool. Tenant isolation still applies
-- to the application role, which is what serves every authenticated request.
create policy tenant_isolation on ical_feeds using (
  current_setting('resmart.tenant_id', true) is not null
  and current_setting('resmart.tenant_id', true)::uuid = tenant_id
);

alter table ical_events enable row level security;
alter table ical_events force row level security;
create policy tenant_isolation on ical_events using (
  current_setting('resmart.tenant_id', true) is not null
  and current_setting('resmart.tenant_id', true)::uuid = tenant_id
);

grant select, insert, update, delete on ical_feeds to resmart_app;
grant select, insert, update, delete on ical_events to resmart_app;
