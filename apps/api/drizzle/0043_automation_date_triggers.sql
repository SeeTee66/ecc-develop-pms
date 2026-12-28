-- Resmart PMS — relative-date triggers for automation rules (FR-23-03, T4.5)
--
-- A rule can now fire on a calendar day derived from a reservation date instead
-- of on an outbox event: `anchor` (arrival/departure) plus `offset_days`
-- (negative = before the anchor). The timer is not stored: the worker recomputes
-- it every tick from the reservation's current dates against the property
-- business date (DEC-05), so moving a booking moves the timer and an execution
-- produced for a stale due date is cancelled at dispatch time.
--
-- Event rules keep the existing shape: trigger_kind = 'event', anchor/offset
-- null. Date rules carry event_type 'automation.date_due' (the synthetic cause
-- materialized by the worker) plus a valid anchor and offset.

alter table automation_rules
  add column trigger_kind text not null default 'event',
  add column anchor text,
  add column offset_days integer;

alter table automation_rules add constraint automation_rules_trigger_kind_check
  check (trigger_kind in ('event', 'date_relative'));

alter table automation_rules add constraint automation_rules_trigger_shape_check
  check (
    (trigger_kind = 'event' and anchor is null and offset_days is null)
    or (
      trigger_kind = 'date_relative'
      and event_type = 'automation.date_due'
      and anchor in ('arrival', 'departure')
      and offset_days between -30 and 30
    )
  );

create index automation_rules_date_trigger_idx
  on automation_rules (tenant_id, trigger_kind, enabled);
