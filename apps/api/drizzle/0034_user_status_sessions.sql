-- Resmart PMS — account deactivation and session revocation (FR-25-02, NFR-02)
--
-- FR-25-02 requires revocable sessions and an account lifecycle; NFR-02 requires
-- revocable sessions. The product has no Redis/store decision, so sessions live
-- in PostgreSQL: one row per login, `revoked_at` marks a dead session. This is
-- precise (no clock-granularity window), survives restarts and works for every
-- API instance without new infrastructure.
--
-- `status` is the account lifecycle; `disabled_at` keeps when it happened (the
-- audit log records who and why). A disabled account cannot log in and every
-- live session it holds is revoked in the same transaction.

alter table users
  add column status text not null default 'active' check (status in ('active', 'disabled')),
  add column disabled_at timestamptz;

-- `disabled_at` must exist iff the account is disabled (no half states).
alter table users
  add constraint users_disabled_at_matches_status
  check ((status = 'disabled') = (disabled_at is not null));

create table user_sessions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  issued_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz
);

create index user_sessions_user_idx on user_sessions (user_id, issued_at desc);

-- Tenant isolation like every other table (ARCH-01, NFR-01).
alter table user_sessions enable row level security;
alter table user_sessions force row level security;
create policy tenant_isolation on user_sessions
  using (current_setting('resmart.tenant_id', true) is not null
         and current_setting('resmart.tenant_id', true)::uuid = tenant_id);

-- The API opens a session at login (app role, tenant GUC set) and revokes it on
-- logout / deactivation. The token hash-free session id is the only credential
-- reference stored; no password material is involved.
grant select (id, tenant_id, user_id, issued_at, expires_at, revoked_at) on user_sessions to resmart_app;
grant insert (id, tenant_id, user_id, issued_at, expires_at, revoked_at) on user_sessions to resmart_app;
grant update (revoked_at) on user_sessions to resmart_app;
grant delete on user_sessions to resmart_app;

-- Status columns the API reads on /users and writes on deactivate/reactivate.
grant select (status, disabled_at) on users to resmart_app;
grant insert (status, disabled_at) on users to resmart_app;
grant update (status, disabled_at) on users to resmart_app;
