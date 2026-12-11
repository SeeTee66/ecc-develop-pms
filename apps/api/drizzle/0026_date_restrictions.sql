-- Resmart PMS — stay restrictions (FR-06-03/05): stop-sell, minimum/maximum
-- stay, closed to arrival/departure, minimum/maximum advance booking, per
-- channel. One row per stay date + room scope (null = whole property) +
-- channel; the most specific applicable row wins whole (explicit precedence).
-- Configuration data, not a ledger: edits and deletions are audited.

create table date_restrictions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  room_id uuid references rooms(id) on delete cascade,
  stay_date date not null,
  channel text not null default 'all' check (channel in ('all', 'direct', 'booking_engine')),
  stop_sell boolean not null default false,
  min_stay integer check (min_stay is null or min_stay >= 1),
  max_stay integer check (max_stay is null or max_stay >= 1),
  closed_to_arrival boolean not null default false,
  closed_to_departure boolean not null default false,
  min_advance_days integer check (min_advance_days is null or min_advance_days >= 0),
  max_advance_days integer check (max_advance_days is null or max_advance_days >= 0),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint date_restrictions_stay_range check (max_stay is null or min_stay is null or max_stay >= min_stay),
  constraint date_restrictions_advance_range check (
    max_advance_days is null or min_advance_days is null or max_advance_days >= min_advance_days
  )
);

-- NULL never equals NULL in a plain unique index: coalesce makes the property
-- scope (room_id null) a single, unambiguous row per date and channel.
create unique index date_restrictions_scope_uniq on date_restrictions (
  tenant_id,
  stay_date,
  channel,
  coalesce(room_id, '00000000-0000-0000-0000-000000000000'::uuid)
);
create index date_restrictions_tenant_date_idx on date_restrictions (tenant_id, stay_date);

alter table date_restrictions enable row level security;
alter table date_restrictions force row level security;
create policy tenant_isolation on date_restrictions using (
  current_setting('resmart.tenant_id', true) is not null
  and current_setting('resmart.tenant_id', true)::uuid = tenant_id
);

grant select, insert, update, delete on date_restrictions to resmart_app;
