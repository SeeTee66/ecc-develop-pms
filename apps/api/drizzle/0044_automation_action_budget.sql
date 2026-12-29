-- Resmart PMS — daily action budget for automation rules (FR-23-09, T4.6)
--
-- Anti-loop guard: a rule can perform at most `max_runs_per_day` actions in the
-- property business day. Further causes are recorded as skipped with an
-- explicit reason until the next business date. Null = unlimited (default).

alter table automation_rules add column max_runs_per_day integer;

alter table automation_rules add constraint automation_rules_max_runs_per_day_check
  check (max_runs_per_day is null or max_runs_per_day between 1 and 1000);
