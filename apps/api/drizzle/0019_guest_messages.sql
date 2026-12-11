-- Resmart PMS — guest messaging (T3.4, FR-12/FR-14)
-- Messages sent to a guest are stored against their reservation so the portal and
-- the reception inbox show the same thread. Transport stays with the email port.

alter table email_log add column reservation_id uuid references reservations(id) on delete cascade;
alter table email_log add column body text;
create index email_log_reservation_idx on email_log (reservation_id, created_at desc);
