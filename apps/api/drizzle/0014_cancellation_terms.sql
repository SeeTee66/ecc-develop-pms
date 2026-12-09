-- Resmart PMS — cancellation terms snapshot (T2, DEC-04)
-- The policy is captured on the reservation at sale time; a later change of the
-- default policy must not rewrite an existing booking's terms.

alter table reservations
  add column cancellation_code text,
  add column cancellation_deadline date,
  add column cancellation_penalty_minor integer check (cancellation_penalty_minor is null or cancellation_penalty_minor >= 0);
