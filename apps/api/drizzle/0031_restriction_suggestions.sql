-- Resmart PMS — assisted RMS: restriction advice (T3.8, FR-07-04)
-- A suggestion is stored advice about the minimum stay worth applying on a
-- room/night. Nothing applies it: there is no writer from this table to
-- date_restrictions (DEC-07b/DEC-08, autonomy A1). Rows are per room and date,
-- open until dismissed, and regenerated deterministically from the same inputs.

create table restriction_suggestions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  room_id uuid not null references rooms(id) on delete cascade,
  stay_date date not null,
  current_min_stay integer,
  suggested_min_stay integer not null check (suggested_min_stay >= 1),
  occupancy_pct integer not null check (occupancy_pct between 0 and 100),
  pickup_nights integer not null check (pickup_nights >= 0),
  rationale text not null,
  status text not null default 'open' check (status in ('open', 'dismissed')),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  dismissed_at timestamptz,
  dismissed_by uuid references users(id) on delete set null
);

create unique index restriction_suggestions_open_uniq
  on restriction_suggestions (tenant_id, room_id, stay_date)
  where status = 'open';
create index restriction_suggestions_window_idx
  on restriction_suggestions (tenant_id, stay_date);

alter table restriction_suggestions enable row level security;
alter table restriction_suggestions force row level security;
create policy tenant_isolation on restriction_suggestions using (
  current_setting('resmart.tenant_id', true) is not null
  and current_setting('resmart.tenant_id', true)::uuid = tenant_id
);
grant select, insert, update, delete on restriction_suggestions to resmart_app;
