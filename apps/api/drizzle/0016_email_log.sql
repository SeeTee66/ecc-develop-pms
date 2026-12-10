-- Resmart PMS — transactional email log (T2.7, DEC-03c: Resend)
-- Every message we try to send is logged, with the provider answer. Sandbox runs
-- record status 'recorded': no network, no invented delivery.

create table email_log (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  kind text not null,
  recipient text not null,
  subject text not null,
  provider text not null check (provider in ('sandbox', 'resend')),
  status text not null check (status in ('recorded', 'sent', 'failed')),
  provider_ref text,
  error text,
  created_at timestamptz not null default now()
);

create index email_log_lookup_idx on email_log (tenant_id, created_at desc);

alter table email_log enable row level security;
alter table email_log force row level security;
create policy tenant_isolation on email_log using (
  current_setting('resmart.tenant_id', true) is not null
  and current_setting('resmart.tenant_id', true)::uuid = tenant_id
);

grant select, insert on email_log to resmart_app;
