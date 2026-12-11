-- Resmart PMS — deterministic automation engine (T4.1, FR-23-01/04/07/09)
-- Event-driven rules with an execution ledger. Actions are restricted to
-- operational tasks and always use the same data model as the operator.
-- One cause produces at most one effect per rule (unique run per event).

create table automation_rules (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  name text not null,
  event_type text not null,
  task_type text not null check (task_type in ($$cleaning$$, $$inspection$$, $$maintenance$$)),
  title text not null,
  enabled boolean not null default true,
  version integer not null default 1,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index automation_rules_name_uniq on automation_rules (tenant_id, lower(name));
create index automation_rules_event_idx on automation_rules (tenant_id, event_type, enabled);

create table automation_runs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  rule_id uuid not null references automation_rules(id) on delete cascade,
  rule_version integer not null,
  event_id bigint not null,
  event_type text not null,
  aggregate_id uuid not null,
  status text not null check (status in ($$executed$$, $$skipped$$, $$failed$$)),
  detail text,
  task_id uuid references tasks(id) on delete set null,
  created_at timestamptz not null default now()
);

-- Same cause + same rule = one execution, even if dispatch is retried.
create unique index automation_runs_once on automation_runs (tenant_id, rule_id, event_id);
create index automation_runs_rule_idx on automation_runs (tenant_id, rule_id, created_at);

create table automation_settings (
  tenant_id uuid primary key references tenants(id) on delete cascade,
  paused boolean not null default false,
  updated_by uuid references users(id) on delete set null,
  updated_at timestamptz not null default now()
);

alter table automation_rules enable row level security;
alter table automation_rules force row level security;
create policy tenant_isolation on automation_rules using (
  current_setting($$resmart.tenant_id$$, true) is not null
  and current_setting($$resmart.tenant_id$$, true)::uuid = tenant_id
);

alter table automation_runs enable row level security;
alter table automation_runs force row level security;
create policy tenant_isolation on automation_runs using (
  current_setting($$resmart.tenant_id$$, true) is not null
  and current_setting($$resmart.tenant_id$$, true)::uuid = tenant_id
);

alter table automation_settings enable row level security;
alter table automation_settings force row level security;
create policy tenant_isolation on automation_settings using (
  current_setting($$resmart.tenant_id$$, true) is not null
  and current_setting($$resmart.tenant_id$$, true)::uuid = tenant_id
);

grant select, insert, update on automation_rules to resmart_app;
grant select, insert, update on automation_runs to resmart_app;
grant select, insert, update on automation_settings to resmart_app;
