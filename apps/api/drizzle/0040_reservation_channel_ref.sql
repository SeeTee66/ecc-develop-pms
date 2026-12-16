-- Resmart PMS — inbound channel reservations (T2.2c)
-- A partner (OTA, metasearch, tour operator) posts a booking referencing its own
-- identifier. The pair (source, externalRef) is the natural key: replays are
-- recognised instead of duplicated, and cancellations can be addressed by the
-- partner's reference rather than ours.

alter table reservations add column source text not null default 'direct';
alter table reservations add column external_ref text;

alter table reservations
  add constraint reservations_source_check
  check (source in ('direct', 'booking', 'expedia', 'airbnb', 'other'));

create unique index reservations_channel_ref_uniq
  on reservations (tenant_id, source, external_ref)
  where external_ref is not null;
