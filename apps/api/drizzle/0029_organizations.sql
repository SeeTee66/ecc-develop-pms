-- Resmart PMS — organizations over properties (T4.3, DEC-19/20/21/22, option B)
-- The tenant stays the property and RLS is untouched (ARCH-01). An organization is a
-- grouping above it; cross-property reads happen only for properties whose admin
-- issued a consent code, and every aggregate read is audited.

create table organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table organization_members (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  role text not null check (role in ('org_admin', 'org_viewer')),
  created_at timestamptz not null default now(),
  unique (organization_id, user_id)
);

-- One-time consent issued by the PROPERTY admin: the organization cannot attach a
-- property by guessing its slug. Code is stored hashed, valid 24h, single use.
create table property_consent_codes (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  code_hash text not null,
  issued_by uuid references users(id) on delete set null,
  issued_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz
);

create table property_grants (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  tenant_id uuid not null references tenants(id) on delete cascade,
  granted_by uuid references users(id) on delete set null,
  granted_at timestamptz not null default now(),
  revoked_at timestamptz,
  revoked_by uuid references users(id) on delete set null
);

create unique index property_grants_active_uniq on property_grants (organization_id, tenant_id) where revoked_at is null;
create index property_grants_tenant_idx on property_grants (tenant_id) where revoked_at is null;

-- Platform-level tables (like `tenants`): the application role needs them to resolve
-- membership, so they are not under tenant RLS. Access is enforced in code: every
-- query is filtered by the membership of the authenticated user.
grant select, insert, update on organizations to resmart_app;
grant select, insert, delete on organization_members to resmart_app;
grant select, insert, update on property_consent_codes to resmart_app;
grant select, insert, update on property_grants to resmart_app;
