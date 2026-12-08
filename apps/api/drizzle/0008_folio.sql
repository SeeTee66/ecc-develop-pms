-- Resmart PMS — folio and cashiering (T1.4, FR-05-01/02)
-- One folio per stay. Room nights are posted once from the reservation price
-- snapshot (never re-priced), manual charges and payments append to the same
-- ledger, and a folio can only be closed when its balance is exactly zero.
-- Movements are append-only for the app role: corrections are compensating
-- entries, not edits.

create table folios (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  stay_id uuid not null references stays(id) on delete cascade,
  reservation_id uuid not null references reservations(id) on delete restrict,
  currency char(3) not null,
  status text not null default 'open' check (status in ('open', 'closed')),
  opened_at timestamptz not null default now(),
  opened_by uuid references users(id) on delete set null,
  closed_at timestamptz,
  closed_by uuid references users(id) on delete set null,
  close_reason text,
  constraint folios_one_per_stay unique (stay_id)
);

create table folio_movements (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  folio_id uuid not null references folios(id) on delete cascade,
  movement_type text not null check (movement_type in ('charge', 'payment')),
  source text not null check (source in ('room_night', 'manual')),
  description text not null,
  amount_minor integer not null check (amount_minor > 0), -- always positive; direction comes from movement_type
  currency char(3) not null,
  stay_date date, -- set for room_night postings
  business_date date,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now()
);

-- A night is posted at most once per folio, even if the folio is reopened.
create unique index folio_room_night_once on folio_movements (folio_id, stay_date) where source = 'room_night';
create index folio_movements_folio_idx on folio_movements (folio_id, created_at);
create index folio_movements_tenant_idx on folio_movements (tenant_id);
create index folios_tenant_idx on folios (tenant_id);

alter table folios enable row level security;
alter table folios force row level security;
create policy tenant_isolation on folios using (
  current_setting('resmart.tenant_id', true) is not null
  and current_setting('resmart.tenant_id', true)::uuid = tenant_id
);

alter table folio_movements enable row level security;
alter table folio_movements force row level security;
create policy tenant_isolation on folio_movements using (
  current_setting('resmart.tenant_id', true) is not null
  and current_setting('resmart.tenant_id', true)::uuid = tenant_id
);

grant select, insert, update on folios to resmart_app;
grant select, insert on folio_movements to resmart_app;
