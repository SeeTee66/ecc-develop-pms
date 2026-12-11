-- Resmart PMS — read-only AI suggestions (T3.5, DEC-07b/DEC-08)
-- Every suggestion is stored with its provider, status and input hash. The AI never
-- writes to reservations, folios, prices or roles: it produces text for a human.

create table ai_suggestions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  reservation_id uuid references reservations(id) on delete cascade,
  kind text not null check (kind in ('summary', 'reply_draft')),
  provider text not null check (provider in ('sandbox', 'openai')),
  status text not null check (status in ('generated', 'fallback', 'failed')),
  content text not null,
  input_hash text not null,
  latency_ms integer,
  created_by uuid,
  created_at timestamptz not null default now()
);

create index ai_suggestions_lookup_idx on ai_suggestions (tenant_id, reservation_id, created_at desc);

alter table ai_suggestions enable row level security;
alter table ai_suggestions force row level security;
create policy tenant_isolation on ai_suggestions using (
  current_setting('resmart.tenant_id', true) is not null
  and current_setting('resmart.tenant_id', true)::uuid = tenant_id
);

grant select, insert on ai_suggestions to resmart_app;
