-- Resmart PMS — MFA TOTP for privileged roles (FR-25-02, NFR-02)
-- Secret encrypted at rest (AES-256-GCM, same key material as webhook secrets);
-- recovery codes stored as SHA-256 hashes and consumed once.

create table user_mfa (
  user_id uuid primary key references users(id) on delete cascade,
  tenant_id uuid not null references tenants(id) on delete cascade,
  secret_enc text not null,
  enabled_at timestamptz,
  created_at timestamptz not null default now()
);

create table user_recovery_codes (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  code_hash text not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

create index user_recovery_codes_user_idx on user_recovery_codes (user_id);

alter table user_mfa enable row level security;
alter table user_mfa force row level security;
create policy tenant_isolation on user_mfa using (
  current_setting('resmart.tenant_id', true) is not null
  and current_setting('resmart.tenant_id', true)::uuid = tenant_id
);

alter table user_recovery_codes enable row level security;
alter table user_recovery_codes force row level security;
create policy tenant_isolation on user_recovery_codes using (
  current_setting('resmart.tenant_id', true) is not null
  and current_setting('resmart.tenant_id', true)::uuid = tenant_id
);

grant select, insert, update, delete on user_mfa to resmart_app;
grant select, insert, update, delete on user_recovery_codes to resmart_app;
