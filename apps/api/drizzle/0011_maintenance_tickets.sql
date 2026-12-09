-- Resmart PMS — maintenance tickets (T1.6, FR-18)
-- A ticket is a defect, not a task: it carries a priority, a room or a free
-- area, and an explicit open → in_progress → resolved cycle with the resolution
-- recorded. Resolution keeps the row (history of the room's technical life).

create table maintenance_tickets (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  room_id uuid references rooms(id) on delete set null, -- null = common area
  title text not null,
  description text not null,
  priority smallint not null default 2 check (priority between 1 and 3), -- 1 = urgent, 3 = low
  state text not null default 'open' check (state in ('open', 'in_progress', 'resolved')),
  reported_by uuid references users(id) on delete set null,
  assigned_to uuid references users(id) on delete set null,
  resolution text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  resolved_at timestamptz
);

create index maintenance_tickets_tenant_state_idx on maintenance_tickets (tenant_id, state, priority);
create index maintenance_tickets_room_idx on maintenance_tickets (room_id, created_at);

alter table maintenance_tickets enable row level security;
alter table maintenance_tickets force row level security;
create policy tenant_isolation on maintenance_tickets using (
  current_setting('resmart.tenant_id', true) is not null
  and current_setting('resmart.tenant_id', true)::uuid = tenant_id
);

grant select, insert, update on maintenance_tickets to resmart_app;
