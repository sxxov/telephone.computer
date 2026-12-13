-- A cache row is valid while its two epochs hold and authz grants the reader every chat it depends on, decided in the
-- transaction that reads or writes it (RFC §7.6): a Space's access no longer moves a counter. access_epoch moved
-- nowhere, and an entitlement lapses with no write, so a counter every revoking write had to remember is gone.
ALTER TABLE suggestion_cache DROP COLUMN access_epoch;

ALTER TABLE spaces DROP COLUMN access_epoch;
