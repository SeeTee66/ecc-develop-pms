-- Resmart PMS — legacy migration pipeline (X.4, E2E-15)
-- Every import starts as a DRY RUN: the export is analysed against the target
-- property, declared legacy totals are reconciled with the rows in the file, and
-- only a run with zero blocking issues can be approved for cutover (DEC-23:
-- big-bang in a night window, old system switched off).
-- This table records analysis evidence; it never stores guest PII.

create table migration_runs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  source_label text not null,
  format text not null check (format in ('resmart.legacy-export/1')),
  payload_sha256 text not null,
  status text not null default 'dry_run' check (status in ('dry_run', 'approved')),
  blocking_count integer not null default 0 check (blocking_count >= 0),
  warning_count integer not null default 0 check (warning_count >= 0),
  summary jsonb not null,
  issues jsonb not null default '[]'::jsonb,
  reconciliation jsonb not null,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  approved_by uuid references users(id) on delete set null,
  approved_at timestamptz,
  approval_note text
);

create index migration_runs_tenant_idx on migration_runs (tenant_id, created_at desc);

alter table migration_runs enable row level security;
alter table migration_runs force row level security;
create policy tenant_isolation on migration_runs using (
  current_setting('resmart.tenant_id', true) is not null
  and current_setting('resmart.tenant_id', true)::uuid = tenant_id
);
grant select, insert, update on migration_runs to resmart_app;
