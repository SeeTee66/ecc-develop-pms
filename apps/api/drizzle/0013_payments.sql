-- Resmart PMS — payments (T2.3, DEC-03a/04)
-- A payment row mirrors a provider intent; the provider reference is unique so a
-- duplicate webhook can never apply twice. Webhook events are recorded separately
-- for the same reason. Card data never touches this database: only references.

create table payments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  reservation_id uuid not null references reservations(id) on delete cascade,
  provider text not null check (provider in ('sandbox', 'stripe')),
  provider_ref text not null,
  kind text not null check (kind in ('deposit', 'balance')),
  amount_minor integer not null check (amount_minor > 0),
  currency char(3) not null,
  status text not null default 'pending' check (status in ('pending', 'succeeded', 'failed', 'refunded')),
  client_secret text, -- provider-issued intent secret, never a card number
  created_at timestamptz not null default now(),
  paid_at timestamptz,
  constraint payments_provider_ref_unique unique (provider, provider_ref)
);

create index payments_reservation_idx on payments (reservation_id, status);
create index payments_tenant_idx on payments (tenant_id);

alter table payments enable row level security;
alter table payments force row level security;
create policy tenant_isolation on payments using (
  current_setting('resmart.tenant_id', true) is not null
  and current_setting('resmart.tenant_id', true)::uuid = tenant_id
);
grant select, insert, update on payments to resmart_app;

create table payment_events (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  provider text not null,
  event_id text not null,
  received_at timestamptz not null default now(),
  constraint payment_events_unique unique (provider, event_id)
);

alter table payment_events enable row level security;
alter table payment_events force row level security;
create policy tenant_isolation on payment_events using (
  current_setting('resmart.tenant_id', true) is not null
  and current_setting('resmart.tenant_id', true)::uuid = tenant_id
);
grant select, insert on payment_events to resmart_app;
