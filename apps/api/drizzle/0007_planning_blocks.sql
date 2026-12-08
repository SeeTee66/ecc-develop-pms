-- Resmart PMS — planning blocks (T1.3, FR-03-03)
-- A block removes inventory from sale for a date range (maintenance, OTA stop,
-- owner use). It is soft-deleted on release so the reason and the actor stay
-- auditable; overlapping reservations are refused by the service before insert.

create table room_date_blocks (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  room_id uuid not null references rooms(id) on delete cascade,
  date_from date not null,
  date_to date not null, -- exclusive, same half-open convention as reservations
  reason text not null,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  released_at timestamptz,
  released_by uuid references users(id) on delete set null,
  release_reason text,
  constraint room_date_blocks_period_ck check (date_to > date_from)
);

-- A room cannot hold two active blocks overlapping the same night.
create index room_date_blocks_room_idx on room_date_blocks (room_id, date_from, date_to);
create index room_date_blocks_tenant_idx on room_date_blocks (tenant_id);

alter table room_date_blocks enable row level security;
alter table room_date_blocks force row level security;
create policy tenant_isolation on room_date_blocks using (
  current_setting('resmart.tenant_id', true) is not null
  and current_setting('resmart.tenant_id', true)::uuid = tenant_id
);

grant select, insert, update on room_date_blocks to resmart_app;
