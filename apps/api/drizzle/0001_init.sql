-- Resmart PMS — initial schema (T0/T1 base)
-- Mirrors src/db/schema.ts. Multi-tenancy: every table carries tenant_id and is
-- protected by RLS. The app connects as a non-superuser role (resmart_app); row
-- visibility is driven by the session GUC resmart.tenant_id, set per request.
-- current_setting(..., true) returns NULL when unset => fail-closed (no rows visible).

CREATE EXTENSION IF NOT EXISTS btree_gist; -- required by the reservation exclusion constraint

CREATE TABLE tenants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  timezone text NOT NULL DEFAULT 'Europe/Rome',   -- IANA zone of the property; drives business dates (spec §5)
  currency char(3) NOT NULL DEFAULT 'EUR',        -- ISO-4217
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE rooms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name text NOT NULL,
  base_rate_minor integer NOT NULL,               -- minor units (cents) — spec §5: no floats for money
  base_rate_currency char(3) NOT NULL DEFAULT 'EUR',
  cleaning_state text NOT NULL DEFAULT 'dirty'
    CHECK (cleaning_state IN ('dirty', 'in_cleaning', 'clean', 'inspected')),
  technical_state text NOT NULL DEFAULT 'available'
    CHECK (technical_state IN ('available', 'out_of_service', 'out_of_inventory')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  room_id uuid NOT NULL REFERENCES rooms(id) ON DELETE RESTRICT,
  guest_name text NOT NULL,                       -- PII minimization: no document numbers in T1
  check_in date NOT NULL,                         -- property-local calendar date (spec §5)
  check_out date NOT NULL,                        -- exclusive night boundary; strictly after check_in
  state text NOT NULL DEFAULT 'provisional'
    CHECK (state IN ('provisional', 'confirmed', 'cancelled', 'no_show', 'completed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Double-booking guard (spec §3.2): two reservations that both hold inventory
-- (provisional | confirmed) may never overlap on the same room. Enforced by the
-- database, not by application logic — a race between two concurrent creates
-- cannot win twice. Cancelled/no_show/completed reservations release the room.
ALTER TABLE reservations ADD CONSTRAINT reservations_no_overlap
  EXCLUDE USING gist (room_id WITH =, daterange(check_in, check_out) WITH &&)
  WHERE (state IN ('provisional', 'confirmed'));

CREATE TABLE stays (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  reservation_id uuid NOT NULL REFERENCES reservations(id) ON DELETE RESTRICT,
  room_id uuid NOT NULL REFERENCES rooms(id) ON DELETE RESTRICT, -- denormalized for planning queries
  check_in date NOT NULL,                           -- inherited from the reservation at stay creation
  check_out date NOT NULL,                          -- inherited; exclusive night boundary
  state text NOT NULL DEFAULT 'awaiting'
    CHECK (state IN ('awaiting', 'in_house', 'finished')),
  check_in_at timestamptz,                          -- actual arrival instant (UTC)
  check_out_at timestamptz,                         -- actual departure instant (UTC)
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX rooms_tenant_idx ON rooms (tenant_id);
CREATE INDEX reservations_tenant_idx ON reservations (tenant_id);
CREATE INDEX reservations_room_dates_idx ON reservations (room_id, check_in, check_out);
CREATE INDEX stays_tenant_idx ON stays (tenant_id);
CREATE INDEX stays_reservation_idx ON stays (reservation_id);

-- ---------- row-level security (spec §3.1) — fail-closed: no GUC => no rows ----------
ALTER TABLE rooms ENABLE ROW LEVEL SECURITY;
ALTER TABLE reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE stays ENABLE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON rooms USING (current_setting('resmart.tenant_id', true) IS NOT NULL AND current_setting('resmart.tenant_id', true)::uuid = tenant_id);
CREATE POLICY tenant_isolation ON reservations USING (current_setting('resmart.tenant_id', true) IS NOT NULL AND current_setting('resmart.tenant_id', true)::uuid = tenant_id);
CREATE POLICY tenant_isolation ON stays USING (current_setting('resmart.tenant_id', true) IS NOT NULL AND current_setting('resmart.tenant_id', true)::uuid = tenant_id);
