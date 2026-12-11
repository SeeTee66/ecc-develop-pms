-- Resmart PMS — guest portal (T3.3, FR-13): pre-stay preferences and requests.
-- The portal is reachable with a per-reservation token, never with the guest's
-- e-mail or a guessable id. No document numbers are collected (DEC-13).

alter table reservations add column portal_token uuid not null default gen_random_uuid();
create unique index reservations_portal_token_uniq on reservations (portal_token);
alter table reservations add column arrival_time text check (arrival_time is null or arrival_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');
alter table reservations add column guest_notes text;

create table guest_requests (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  reservation_id uuid not null references reservations(id) on delete cascade,
  kind text not null check (kind in ('late_checkin', 'extra_bed', 'crib', 'transfer', 'other')),
  note text,
  status text not null default 'open' check (status in ('open', 'done', 'declined')),
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);

create index guest_requests_reservation_idx on guest_requests (reservation_id, created_at);
create index guest_requests_open_idx on guest_requests (tenant_id, status);

alter table guest_requests enable row level security;
alter table guest_requests force row level security;
create policy tenant_isolation on guest_requests using (
  current_setting('resmart.tenant_id', true) is not null
  and current_setting('resmart.tenant_id', true)::uuid = tenant_id
);

grant select, insert, update on guest_requests to resmart_app;
