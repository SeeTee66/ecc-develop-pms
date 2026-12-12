-- Resmart PMS — staff invitations (FR-25-02)
--
-- An administrator invites a colleague by email instead of choosing a password
-- for them: the invite carries the role, expires, is single use and stores only
-- the SHA-256 of the token. Accepting it creates the account with the password
-- chosen by the person. Invites keep the lifecycle evidence (accepted_at,
-- revoked_at) and never contain credentials.

create table user_invites (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  email text not null,
  name text not null,
  role text not null check (role in ('admin', 'duty_manager', 'reception', 'housekeeping', 'accounting')),
  token_hash text not null unique,
  expires_at timestamptz not null,
  accepted_at timestamptz,
  revoked_at timestamptz,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now()
);

create index user_invites_tenant_idx on user_invites (tenant_id, created_at desc);
-- One live invite per (tenant, email): re-inviting replaces the pending row.
create unique index user_invites_pending_unique
  on user_invites (tenant_id, email)
  where accepted_at is null and revoked_at is null;

alter table user_invites enable row level security;
alter table user_invites force row level security;
create policy tenant_isolation on user_invites
  using (current_setting('resmart.tenant_id', true) is not null
         and current_setting('resmart.tenant_id', true)::uuid = tenant_id);

grant select (id, tenant_id, email, name, role, expires_at, accepted_at, revoked_at, created_at) on user_invites to resmart_app;
grant insert (id, tenant_id, email, name, role, token_hash, expires_at, accepted_at, revoked_at, created_by, created_at) on user_invites to resmart_app;
grant update (accepted_at, revoked_at) on user_invites to resmart_app;
