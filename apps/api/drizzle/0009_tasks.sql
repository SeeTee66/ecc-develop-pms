-- Resmart PMS — operational tasks (T1.5, FR-19 + FR-17 hook)
-- A check-out creates a cleaning task for the room in the same transaction that
-- finishes the stay, so housekeeping never polls for departures. Tasks are
-- operational records: assignment and completion are audited, nothing deleted.

create table tasks (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  room_id uuid not null references rooms(id) on delete cascade,
  stay_id uuid references stays(id) on delete set null,
  task_type text not null check (task_type in ('cleaning', 'inspection', 'maintenance')),
  state text not null default 'pending' check (state in ('pending', 'in_progress', 'done')),
  origin text not null default 'manual' check (origin in ('checkout', 'manual')),
  title text not null,
  assigned_to uuid references users(id) on delete set null,
  notes text,
  due_date date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz
);

create index tasks_tenant_state_idx on tasks (tenant_id, state);
create index tasks_room_idx on tasks (room_id, created_at);

alter table tasks enable row level security;
alter table tasks force row level security;
create policy tenant_isolation on tasks using (
  current_setting('resmart.tenant_id', true) is not null
  and current_setting('resmart.tenant_id', true)::uuid = tenant_id
);

grant select, insert, update on tasks to resmart_app;
