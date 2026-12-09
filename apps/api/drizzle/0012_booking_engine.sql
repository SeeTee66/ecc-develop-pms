-- Resmart PMS — public booking engine foundations (T2.1, FR-09)
-- Tenants get a public slug; a hold reserves inventory for a short window and is
-- the only way an anonymous guest can block a room. Bookings are idempotent by
-- (tenant, Idempotency-Key) so a retried request cannot sell twice.

alter table tenants add column slug text;
update tenants set slug = 'hotel-' || substr(id::text, 1, 8) where slug is null;
alter table tenants alter column slug set not null;
create unique index tenants_slug_unique on tenants (slug);

create table booking_holds (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  room_id uuid not null references rooms(id) on delete cascade,
  check_in date not null,
  check_out date not null,
  token text not null unique,
  guest_name text not null,
  guest_email text not null,
  state text not null default 'active' check (state in ('active', 'consumed', 'expired', 'released')),
  expires_at timestamptz not null,
  total_minor integer not null check (total_minor >= 0), -- price quoted when the hold was taken
  currency char(3) not null,
  quote_nights jsonb not null, -- [{date, amountMinor, planId}] frozen with the quote
  reservation_id uuid references reservations(id) on delete set null,
  created_at timestamptz not null default now(),
  consumed_at timestamptz,
  constraint booking_holds_period_ck check (check_out > check_in)
);

create index booking_holds_lookup_idx on booking_holds (tenant_id, room_id, state, expires_at);

alter table booking_holds enable row level security;
alter table booking_holds force row level security;
create policy tenant_isolation on booking_holds using (
  current_setting('resmart.tenant_id', true) is not null
  and current_setting('resmart.tenant_id', true)::uuid = tenant_id
);
grant select, insert, update on booking_holds to resmart_app;

create table booking_idempotency (
  tenant_id uuid not null references tenants(id) on delete cascade,
  idempotency_key text not null,
  reservation_id uuid not null references reservations(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (tenant_id, idempotency_key)
);

alter table booking_idempotency enable row level security;
alter table booking_idempotency force row level security;
create policy tenant_isolation on booking_idempotency using (
  current_setting('resmart.tenant_id', true) is not null
  and current_setting('resmart.tenant_id', true)::uuid = tenant_id
);
grant select, insert on booking_idempotency to resmart_app;
