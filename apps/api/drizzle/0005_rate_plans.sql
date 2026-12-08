-- Resmart PMS — rate plans (T1, FR-06-01/02/05)
-- Mirrors src/db/schema.ts. A plan is a validity window with an optional room
-- scope (NULL = whole property), an optional day-of-week filter and an explicit
-- precedence. Overlaps are allowed but resolved deterministically: room-specific
-- beats property-wide, then the highest priority; a tie refuses the quote
-- (RATE_PLAN_AMBIGUOUS) instead of publishing an unexplainable price.

create table rate_plans (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  room_id uuid references rooms(id) on delete cascade, -- null = whole property
  name text not null,
  amount_minor integer not null check (amount_minor > 0), -- integer minor units, no floats
  currency char(3) not null default 'EUR',
  valid_from date not null,
  valid_to date not null,
  days_of_week smallint[], -- 0 = Sunday .. 6 = Saturday; null = every day
  priority integer not null default 0,
  min_rate_minor integer,
  max_rate_minor integer,
  deactivated_at timestamptz, -- soft delete: the price history stays compiled and auditable
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint rate_plans_period_ck check (valid_to >= valid_from),
  constraint rate_plans_min_ck check (min_rate_minor is null or min_rate_minor > 0),
  constraint rate_plans_max_ck check (max_rate_minor is null or max_rate_minor > 0),
  constraint rate_plans_bounds_ck check (
    min_rate_minor is null or max_rate_minor is null or max_rate_minor >= min_rate_minor
  )
);

create index rate_plans_tenant_idx on rate_plans (tenant_id);
create index rate_plans_room_idx on rate_plans (room_id, valid_from, valid_to);

-- ---------- row-level security (spec §3.1) — fail-closed, same pattern as 0001/0004 ----------
alter table rate_plans enable row level security;
alter table rate_plans force row level security;
create policy tenant_isolation on rate_plans using (
  current_setting('resmart.tenant_id', true) is not null
  and current_setting('resmart.tenant_id', true)::uuid = tenant_id
);

grant select, insert, update on rate_plans to resmart_app;
