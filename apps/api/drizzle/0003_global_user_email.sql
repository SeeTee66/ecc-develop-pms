-- Login accepts email without a tenant selector, so each normalized email
-- must identify at most one user across the platform.
ALTER TABLE users DROP CONSTRAINT users_tenant_email_unique;
ALTER TABLE users ADD CONSTRAINT users_email_unique UNIQUE (email);
