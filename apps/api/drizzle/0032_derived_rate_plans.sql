-- Resmart PMS — derived rate plans (FR-06-02): fixed/percentage differences,
-- rounding modes and min/max bounds resolved by the single quote loader.
-- Cycles, missing bases and non-positive results are refused at quote time
-- (RATE_DERIVATION_CYCLE / RATE_DERIVATION_MISSING / INVALID_RATE).

alter table rate_plans alter column amount_minor drop not null;

alter table rate_plans
  add column base_plan_id uuid,
  add column derivation_kind text,
  add column derivation_value integer,
  add column rounding text not null default 'none';

alter table rate_plans
  add constraint rate_plans_base_fk foreign key (base_plan_id) references rate_plans(id) on delete restrict,
  add constraint rate_plans_shape_ck check (
    (base_plan_id is null and derivation_kind is null and derivation_value is null and amount_minor is not null)
    or (base_plan_id is not null and derivation_kind in ('fixed', 'percent') and derivation_value is not null and amount_minor is null)
  ),
  add constraint rate_plans_derivation_ck check (
    derivation_value is null
    or (derivation_kind = 'fixed' and derivation_value <> 0)
    or (derivation_kind = 'percent' and derivation_value between -100 and 500)
  ),
  add constraint rate_plans_rounding_ck check (rounding in ('none', 'up', 'down', 'nearest')),
  add constraint rate_plans_base_self_ck check (base_plan_id is null or base_plan_id <> id);

create index rate_plans_base_idx on rate_plans (base_plan_id);
