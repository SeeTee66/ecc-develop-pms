-- Resmart PMS — automation retries, error queue and resume from checkpoint (FR-23-08)
--
-- A failed action is no longer a dead end: the run keeps the attempt count,
-- the last error and when the next attempt is due. After the maximum number of
-- attempts the run moves to the explicit error queue ('dead') and only an
-- operator can retry it. Retrying reuses the same run row (one cause = one
-- effect) and resumes from its checkpoint: a task already created is never
-- created a second time.

alter table automation_runs drop constraint automation_runs_status_check;
alter table automation_runs add constraint automation_runs_status_check
  check (status in ('executed', 'skipped', 'failed', 'dead'));

-- Number of attempts already made for this run (the first attempt is 1).
alter table automation_runs add column attempts integer not null default 1;
-- When the next automatic attempt is due; null when nothing is scheduled.
alter table automation_runs add column next_attempt_at timestamptz;
alter table automation_runs add column last_error text;

create index automation_runs_retry_idx on automation_runs (tenant_id, status, next_attempt_at);
