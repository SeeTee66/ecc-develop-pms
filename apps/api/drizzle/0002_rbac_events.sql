-- Resmart PMS — users (RBAC), audit trail, event outbox (T1)
-- Mirrors src/db/schema.ts. Applied after 0001_init.sql.

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  email text NOT NULL,
  name text NOT NULL,
  role text NOT NULL
    CHECK (role IN ('admin', 'duty_manager', 'reception', 'housekeeping', 'accounting')),
  password_hash text NOT NULL,                     -- bcrypt; never returned by any endpoint
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT users_tenant_email_unique UNIQUE (tenant_id, email)
);

CREATE TABLE audit_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  entity_type text NOT NULL,                        -- 'room' | 'reservation' | 'stay'
  entity_id uuid NOT NULL,
  action text NOT NULL,                             -- e.g. 'reservation.no_show'
  reason text,                                      -- required for corrections (no-show / completed) — spec §3.2
  actor_id uuid REFERENCES users(id) ON DELETE SET NULL, -- null = system (bootstrap, scheduled jobs)
  at timestamptz NOT NULL DEFAULT now()
);

-- Outbox (spec §3.3): events are written in the SAME transaction as the change;
-- a publisher drains them later. Duplicates must not corrupt state: (aggregate_id,
-- version) is unique and the consumer dedupes on it. Payloads stay minimal — no PII.
CREATE TABLE outbox (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  event_type text NOT NULL,                         -- e.g. 'reservation.confirmed'
  aggregate_id uuid NOT NULL,                       -- the entity that changed
  version integer NOT NULL,                         -- per-aggregate monotonic counter
  payload jsonb,                                    -- minimal, no PII (spec §3.3)
  correlation_id uuid,                              -- links related events (e.g. stay + reservation)
  occurred_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz,                         -- null = not yet published
  CONSTRAINT outbox_aggregate_version_unique UNIQUE (aggregate_id, version)
);

CREATE INDEX audit_tenant_idx ON audit_log (tenant_id);
CREATE INDEX audit_entity_idx ON audit_log (entity_type, entity_id);
CREATE INDEX outbox_unpublished_idx ON outbox (published_at);

-- ---------- row-level security (spec §3.1) — fail-closed: no GUC => no rows ----------
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE outbox ENABLE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON users USING (current_setting('resmart.tenant_id', true) IS NOT NULL AND current_setting('resmart.tenant_id', true)::uuid = tenant_id);
CREATE POLICY tenant_isolation ON audit_log USING (current_setting('resmart.tenant_id', true) IS NOT NULL AND current_setting('resmart.tenant_id', true)::uuid = tenant_id);
CREATE POLICY tenant_isolation ON outbox USING (current_setting('resmart.tenant_id', true) IS NOT NULL AND current_setting('resmart.tenant_id', true)::uuid = tenant_id);

-- ---------- app role privileges (spec §3.1) ----------
-- resmart_app is the non-superuser role the API connects with (tenant-db.ts).
-- The role must exist BEFORE this migration runs (test setup creates it; the
-- deploy script must do the same). Least privilege per request path:
--  * tenants / users are admin-pool only (bootstrap + login) — no grants here.
--  * audit_log is append-only: INSERT, never UPDATE/DELETE.
GRANT USAGE ON SCHEMA public TO resmart_app;

GRANT SELECT, INSERT, UPDATE ON rooms, reservations, stays TO resmart_app;
GRANT SELECT, INSERT ON audit_log TO resmart_app;
GRANT SELECT, INSERT, UPDATE ON outbox TO resmart_app;

-- identity columns: the app role must be able to advance these sequences
GRANT USAGE, SELECT ON SEQUENCE audit_log_id_seq TO resmart_app;
GRANT USAGE, SELECT ON SEQUENCE outbox_id_seq TO resmart_app;
