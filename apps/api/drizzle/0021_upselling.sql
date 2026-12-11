-- Resmart PMS — upselling (T3.6, FR-15): catalogue offers, sell against an open stay,
-- post the charge on the folio and keep the sale traceable.

alter table folio_movements drop constraint folio_movements_source_check;
alter table folio_movements add constraint folio_movements_source_check check (source in ('room_night', 'manual', 'upsell'));

create table upsell_offers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  name text not null,
  description text,
  price_minor integer not null check (price_minor > 0),
  currency char(3) not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  deactivated_at timestamptz
);

create unique index upsell_offers_name_uniq on upsell_offers (tenant_id, lower(name));
create index upsell_offers_active_idx on upsell_offers (tenant_id, active);

create table upsell_sales (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  stay_id uuid not null references stays(id) on delete cascade,
  offer_id uuid not null references upsell_offers(id) on delete restrict,
  folio_movement_id uuid not null references folio_movements(id) on delete cascade,
  price_minor integer not null,
  currency char(3) not null,
  sold_by uuid references users(id) on delete set null,
  sold_at timestamptz not null default now()
);

create unique index upsell_sales_once on upsell_sales (tenant_id, stay_id, offer_id);

alter table upsell_offers enable row level security;
alter table upsell_offers force row level security;
create policy tenant_isolation on upsell_offers using (
  current_setting('resmart.tenant_id', true) is not null
  and current_setting('resmart.tenant_id', true)::uuid = tenant_id
);

alter table upsell_sales enable row level security;
alter table upsell_sales force row level security;
create policy tenant_isolation on upsell_sales using (
  current_setting('resmart.tenant_id', true) is not null
  and current_setting('resmart.tenant_id', true)::uuid = tenant_id
);

grant select, insert, update on upsell_offers to resmart_app;
grant select, insert on upsell_sales to resmart_app;
