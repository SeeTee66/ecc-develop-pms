-- Resmart PMS — group blocks / allotment (T3.7, FR-10-03/04, QA-03)
-- A group contract holds room inventory. The allocation is materialised as
-- ordinary room_date_blocks rows (tagged with group_block_id) so every existing
-- inventory path — availability, planning, reservation create, channel push —
-- keeps one source of "not for sale". Pickup shrinks/releases those rows and
-- creates a reservation, so a night is never held twice.

create table group_blocks (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  name text not null,
  company_name text,
  contact_name text,
  check_in date not null,
  check_out date not null,
  cutoff_date date not null,              -- unclaimed rooms must be released by this date
  rate_minor integer check (rate_minor is null or rate_minor > 0), -- contract rate/night; null = current rates
  currency char(3) not null,
  status text not null default $$open$$ check (status in ($$open$$, $$released$$)),
  notes text,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  released_at timestamptz,
  release_reason text,
  constraint group_blocks_period_ck check (check_out > check_in),
  constraint group_blocks_cutoff_ck check (cutoff_date <= check_out)
);

create index group_blocks_tenant_idx on group_blocks (tenant_id, check_in);
create index group_blocks_status_idx on group_blocks (tenant_id, status);

alter table group_blocks enable row level security;
alter table group_blocks force row level security;
create policy tenant_isolation on group_blocks using (
  current_setting($$resmart.tenant_id$$, true) is not null
  and current_setting($$resmart.tenant_id$$, true)::uuid = tenant_id
);

grant select, insert, update on group_blocks to resmart_app;

-- Inventory link (the allocation itself lives in room_date_blocks).
alter table room_date_blocks add column group_block_id uuid references group_blocks(id) on delete cascade;
create index room_date_blocks_group_idx on room_date_blocks (group_block_id) where group_block_id is not null;

-- Pickup link: a reservation created from a block remembers its contract.
alter table reservations add column group_block_id uuid references group_blocks(id) on delete set null;
create index reservations_group_idx on reservations (group_block_id) where group_block_id is not null;
