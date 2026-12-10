-- Resmart PMS — guest registry (T3.1, FR-11 CRM / DEC-07 GDPR)
-- Guests are tenant-scoped profiles identified by e-mail. Marketing consent is
-- stored with its source and timestamp: consent is evidence, not a boolean guess.

create table guests (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  first_name text not null,
  last_name text not null,
  email text, -- normalised lowercase; null once anonymised
  phone text,
  language char(2) not null default 'it',
  notes text,
  marketing_consent boolean not null default false,
  consent_source text, -- 'reception' | 'booking_engine' | 'import'
  consent_at timestamptz,
  anonymised_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index guests_email_uniq on guests (tenant_id, lower(email)) where email is not null;
create index guests_name_idx on guests (tenant_id, last_name, first_name);

alter table reservations add column guest_id uuid references guests(id) on delete set null;
create index reservations_guest_idx on reservations (guest_id);

alter table guests enable row level security;
alter table guests force row level security;
create policy tenant_isolation on guests using (
  current_setting('resmart.tenant_id', true) is not null
  and current_setting('resmart.tenant_id', true)::uuid = tenant_id
);

grant select, insert, update on guests to resmart_app;
