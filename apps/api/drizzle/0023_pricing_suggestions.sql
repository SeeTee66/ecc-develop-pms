-- Resmart PMS — assisted RMS suggestions (T3.8, FR-07-01/03/04)
-- Stored, explainable price recommendations. Nothing applies them: there is no
-- write path from a suggestion to a rate (DEC-07b/DEC-08, autonomy A1).

create table pricing_suggestions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  room_id uuid not null references rooms(id) on delete cascade,
  stay_date date not null,
  current_rate_minor integer not null check (current_rate_minor >= 0),
  suggested_rate_minor integer not null check (suggested_rate_minor >= 0),
  floor_minor integer not null check (floor_minor >= 0),
  ceiling_minor integer not null check (ceiling_minor >= floor_minor),
  currency char(3) not null,
  occupancy_pct integer not null check (occupancy_pct between 0 and 100),
  pickup_nights integer not null default 0 check (pickup_nights >= 0),
  rationale text not null,
  status text not null default $$open$$ check (status in ($$open$$, $$dismissed$$)),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  dismissed_at timestamptz,
  dismissed_by uuid references users(id) on delete set null,
  constraint pricing_suggestions_band_ck check (suggested_rate_minor between floor_minor and ceiling_minor)
);

-- One open suggestion per room/date: regenerating refreshes it instead of piling up.
create unique index pricing_suggestions_open_uniq on pricing_suggestions (tenant_id, room_id, stay_date) where status = $$open$$;
create index pricing_suggestions_window_idx on pricing_suggestions (tenant_id, stay_date);

alter table pricing_suggestions enable row level security;
alter table pricing_suggestions force row level security;
create policy tenant_isolation on pricing_suggestions using (
  current_setting($$resmart.tenant_id$$, true) is not null
  and current_setting($$resmart.tenant_id$$, true)::uuid = tenant_id
);

grant select, insert, update on pricing_suggestions to resmart_app;
