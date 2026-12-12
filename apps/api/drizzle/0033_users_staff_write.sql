-- Resmart PMS — staff users write grant (FR-25-02 partial)
-- The API creates accounts on the tenant-scoped app role, so the existing RLS
-- policy on users (tenant_isolation) also acts as WITH CHECK: a row can only be
-- inserted for the tenant in resmart.tenant_id. No UPDATE/DELETE grant yet, and
-- the bcrypt hash stays unreadable because no SELECT grant covers that column.

-- Drizzle lists every mapped column explicitly (id and created_at as DEFAULT), and
-- Postgres then needs the privilege on those columns too.
grant insert (id, tenant_id, email, name, role, password_hash, created_at) on users to resmart_app;
