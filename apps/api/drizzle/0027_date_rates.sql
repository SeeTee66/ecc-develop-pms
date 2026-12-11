-- Resmart PMS — calendar rates (FR-06-06): explicit per-night price, edited in
-- batch with a preview and a comparison. This is a layer above rate plans, not
-- a plan: at most one row per tenant + stay date + scope (null room = whole
-- property). A room row beats a property row, and both beat any plan or the
-- room base rate, so a night's price always has a single, explainable source.

create table date_rates (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  room_id uuid references rooms(id) on delete cascade,
  stay_date date not null,
  amount_minor integer not null check (amount_minor > 0),
  currency text not null default 'EUR' check (char_length(currency) = 3),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- NULL never equals NULL in a plain unique index: coalesce makes the property
-- scope (room_id null) a single row per date.
create unique index date_rates_scope_uniq on date_rates (
  tenant_id,
  stay_date,
  coalesce(room_id, '00000000-0000-0000-0000-000000000000'::uuid)
);
create index date_rates_tenant_date_idx on date_rates (tenant_id, stay_date);

alter table date_rates enable row level security;
alter table date_rates force row level security;
create policy tenant_isolation on date_rates using (
  current_setting('resmart.tenant_id', true) is not null
  and current_setting('resmart.tenant_id', true)::uuid = tenant_id
);

grant select, insert, update, delete on date_rates to resmart_app;
