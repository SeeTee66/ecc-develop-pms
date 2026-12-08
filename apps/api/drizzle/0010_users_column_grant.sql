-- Resmart PMS — column-level read grant on users (T1.5 support)
-- Task assignment must validate the assignee without exposing credentials:
-- the app role gets SELECT on identity columns only, never password_hash.
-- Row visibility still comes from the tenant RLS policy on `users`.

grant select (id, tenant_id, email, name, role, created_at) on users to resmart_app;
