-- Resmart PMS — reservation price snapshot (T1.2, FR-05-01, spec §3.1/§6.1)
-- A confirmed commercial object must remember what was sold. Prices are
-- captured night by night at creation and never rewritten: a later rate change
-- alters future quotes, not the reservation already on the books.
-- The app role has SELECT/INSERT only, so immutability is enforced by grants,
-- not only by application code.

alter table reservations
  add column total_minor integer check (total_minor is null or total_minor >= 0),
  add column currency char(3),
  add column priced_at timestamptz;

create table reservation_rate_nights (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  reservation_id uuid not null references reservations(id) on delete cascade,
  stay_date date not null,
  amount_minor integer not null check (amount_minor >= 0), -- integer minor units
  currency char(3) not null,
  plan_id uuid references rate_plans(id) on delete set null, -- provenance, not a live link
  created_at timestamptz not null default now(),
  constraint reservation_rate_nights_unique_night unique (reservation_id, stay_date)
);

create index reservation_rate_nights_reservation_idx on reservation_rate_nights (reservation_id, stay_date);
create index reservation_rate_nights_tenant_idx on reservation_rate_nights (tenant_id);

alter table reservation_rate_nights enable row level security;
alter table reservation_rate_nights force row level security;
create policy tenant_isolation on reservation_rate_nights using (
  current_setting('resmart.tenant_id', true) is not null
  and current_setting('resmart.tenant_id', true)::uuid = tenant_id
);

-- No UPDATE/DELETE: the snapshot is append-only for the application role.
grant select, insert on reservation_rate_nights to resmart_app;
