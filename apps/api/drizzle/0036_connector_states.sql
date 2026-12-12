-- Resmart PMS — connector health and pause (FR-25-06)
--
-- The integration console reports every outbound adapter from the evidence the
-- adapter itself produced (channel_pushes, email_log, ai_suggestions, payments,
-- webhook_deliveries) and lets an administrator pause the ones that only send
-- data outward. A paused connector fails loudly (ARI) or records a 'suppressed'
-- email instead of pretending it was sent: degradation is explicit, never silent
-- (DEC-15).
--
-- Only the pausable adapters are stored: an absent row means 'enabled', so the
-- default is the current behaviour and no backfill is needed.

create table connector_states (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  connector text not null check (connector in ('siteminder_ari', 'resend_email', 'openai_ai')),
  enabled boolean not null default true,
  reason text,
  updated_by uuid references users(id) on delete set null,
  updated_at timestamptz not null default now(),
  unique (tenant_id, connector)
);

alter table connector_states enable row level security;
alter table connector_states force row level security;
create policy tenant_isolation on connector_states using (
  current_setting('resmart.tenant_id', true) is not null
  and current_setting('resmart.tenant_id', true)::uuid = tenant_id
);

grant select, insert, update on connector_states to resmart_app;

-- A paused email connector does not call the provider: the attempt is still
-- recorded, with an honest status, so nobody mistakes it for a delivery.
alter table email_log drop constraint email_log_status_check;
alter table email_log add constraint email_log_status_check
  check (status in ('recorded', 'sent', 'failed', 'suppressed'));
