-- Resmart PMS — legacy migration APPLY phase (X.4, E2E-15, DEC-23)
--
-- The dry run analyses; approval authorises the night window; APPLY is the
-- transactional write of the validated envelope into this property. A run can be
-- applied once and only from the 'approved' state: the payload hash recorded by
-- the dry run must match the envelope presented again at apply time, so the data
-- that lands is exactly the data that was reconciled.
--
-- Counts are stored as evidence (what was created vs reused), never guest PII.

alter table migration_runs drop constraint if exists migration_runs_status_check;

do $$
declare c record;
begin
  for c in
    select conname
    from pg_constraint
    where conrelid = 'migration_runs'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) like '%dry_run%'
  loop
    execute format('alter table migration_runs drop constraint %I', c.conname);
  end loop;
end $$;

alter table migration_runs
  add constraint migration_runs_status_check check (status in ('dry_run', 'approved', 'applied'));

alter table migration_runs add column if not exists applied_by uuid references users(id) on delete set null;
alter table migration_runs add column if not exists applied_at timestamptz;
alter table migration_runs add column if not exists apply_note text;
alter table migration_runs add column if not exists applied_counts jsonb;
