-- Resmart PMS — business-date close: checkpoint + posted room nights (T0)
-- Mirrors src/db/schema.ts. Applied after 0003_global_user_email.sql.
--
-- Spec: §3.3 (business_date.closed is a first-class event), §5 + DEC-05
-- (property-local business date), FR-04-06 + E2E-08 (resumable close: no
-- duplicate nights, the date advances exactly once).

-- Commercial calendar pointer per tenant (property-local YYYY-MM-DD). Legacy rows
-- backfill with the current UTC day; the application always writes it in the
-- tenant's timezone (bootstrap, and each close advances it).
alter table tenants
  add column business_date text not null default (date_trunc('day', now()))::text;

-- One row per (tenant, business date). `step` is the NEXT step to execute —
-- the checkpoint a crashed/aborted close resumes from.
create table business_date_closes (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  business_date text not null,
  state text not null check (state in ('running', 'closed')),
  step text not null check (step in ('prerequisites', 'room_nights', 'reconciliation', 'advance')),
  posted_nights integer not null default 0,
  error text,
  started_at timestamptz not null default now(),
  closed_at timestamptz,
  unique (tenant_id, business_date)
);

-- Posted room nights — the T0 "movements" of a close (DEC-13: minimal, no folio).
-- Immutable once posted; the (tenant, business_date, stay) unique key makes the
-- room_nights step idempotent across resumes (on-conflict: skip).
create table business_date_room_nights (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  room_id uuid not null references rooms(id) on delete cascade,
  stay_id uuid not null references stays(id) on delete cascade,
  business_date text not null,
  posted_at timestamptz not null default now(),
  unique (tenant_id, business_date, stay_id)
);

create index business_date_closes_tenant_idx on business_date_closes (tenant_id);
create index business_date_room_nights_tenant_date_idx on business_date_room_nights (tenant_id, business_date);

-- ---------- row-level security (spec §3.1) — fail-closed, same pattern as 0001/0002 ----------
ALTER TABLE business_date_closes ENABLE ROW LEVEL SECURITY;
ALTER TABLE business_date_closes FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON business_date_closes USING (current_setting('resmart.tenant_id', true) IS NOT NULL AND current_setting('resmart.tenant_id', true)::uuid = tenant_id);

ALTER TABLE business_date_room_nights ENABLE ROW LEVEL SECURITY;
ALTER TABLE business_date_room_nights FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON business_date_room_nights USING (current_setting('resmart.tenant_id', true) IS NOT NULL AND current_setting('resmart.tenant_id', true)::uuid = tenant_id);

-- App-role privileges: the app owns its close checkpoint (tenant-scoped updates);
-- posted nights are append-only. The tenants pointer is written only via the admin
-- pool (bootstrap; the advance step runs on an admin client carrying the tenant GUC).
GRANT SELECT, INSERT, UPDATE ON business_date_closes TO resmart_app;
GRANT SELECT, INSERT ON business_date_room_nights TO resmart_app;
REVOKE UPDATE, DELETE ON business_date_room_nights FROM resmart_app;
GRANT UPDATE (business_date) ON tenants TO resmart_app;
