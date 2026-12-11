-- Resmart PMS — price adjustments (FR-06-04), non-fiscal perimeter.
-- Occupancy supplements and discounts/promotions with explicit conditions.
-- Applied by the single quote loader; the reservation snapshots the lines.
-- Taxes and statutory rates are deliberately absent (B.6 validates them).

create table rate_adjustments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  room_id uuid references rooms(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 200),
  kind text not null check (kind in ('occupancy_supplement', 'discount')),
  valid_from date not null,
  valid_to date not null check (valid_to >= valid_from),
  days_of_week smallint[],
  min_nights integer check (min_nights is null or min_nights >= 1),
  percent integer check (percent is null or (percent between 1 and 100)),
  amount_minor integer check (amount_minor is null or amount_minor > 0),
  included_occupancy integer check (included_occupancy is null or included_occupancy >= 0),
  extra_person_minor integer check (extra_person_minor is null or extra_person_minor > 0),
  max_occupancy integer check (max_occupancy is null or max_occupancy >= 1),
  priority integer not null default 0,
  deactivated_at timestamptz,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint rate_adjustments_shape check (
    (kind = 'occupancy_supplement'
      and included_occupancy is not null
      and extra_person_minor is not null
      and percent is null
      and amount_minor is null)
    or (kind = 'discount'
      and included_occupancy is null
      and extra_person_minor is null
      and ((percent is not null) <> (amount_minor is not null)))
  )
);
create index rate_adjustments_tenant_idx on rate_adjustments (tenant_id, valid_from, valid_to);
create index rate_adjustments_room_idx on rate_adjustments (room_id);

alter table rate_adjustments enable row level security;
alter table rate_adjustments force row level security;
create policy tenant_isolation on rate_adjustments using (
  current_setting('resmart.tenant_id', true) is not null
  and current_setting('resmart.tenant_id', true)::uuid = tenant_id
);
grant select, insert, update, delete on rate_adjustments to resmart_app;

create table reservation_price_adjustments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  reservation_id uuid not null references reservations(id) on delete cascade,
  adjustment_id uuid references rate_adjustments(id) on delete set null,
  name text not null,
  kind text not null check (kind in ('occupancy_supplement', 'discount')),
  nights integer not null check (nights > 0),
  per_night_minor integer not null,
  percent integer,
  amount_minor integer not null,
  detail text not null,
  created_at timestamptz not null default now()
);
create index reservation_price_adjustments_res_idx on reservation_price_adjustments (reservation_id);

alter table reservation_price_adjustments enable row level security;
alter table reservation_price_adjustments force row level security;
create policy tenant_isolation on reservation_price_adjustments using (
  current_setting('resmart.tenant_id', true) is not null
  and current_setting('resmart.tenant_id', true)::uuid = tenant_id
);
grant select, insert on reservation_price_adjustments to resmart_app;

alter table reservations add column subtotal_minor integer;
alter table booking_holds add column subtotal_minor integer not null default 0;
alter table booking_holds add column quote_adjustments jsonb not null default '[]'::jsonb;
