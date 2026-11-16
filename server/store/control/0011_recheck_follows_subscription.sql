-- A store subscription's recheck goes with it (RFC §7.7). A Play ref is the purchase token, and the recheck's key
-- names the subscription by it. An account's erasure deletes its users row, whose cascade deletes its subscriptions;
-- this trigger, which a cascade fires too, deletes each one's recheck in the same transaction, so no copy of the token
-- waits in deferred until its period ends. secure_delete zeroes the row's bytes and its key's index entry as their
-- pages are freed.
--
-- SQLite refuses to rename a table while a trigger names a table that does not exist, so a migration that rebuilds
-- deferred, as each new kind's does, drops this trigger before it drops deferred and creates it again after the rename.
-- One that does not drop it fails as it applies. A migration that rebuilds store_subscriptions, as a new store, plan or
-- status does, declares recheck_key in the new table and loses the trigger with the old one, so it creates it again
-- too. One that does not fails control's tests and billing's.

-- The key of the subscription's recheck in deferred, one per subscription: the store's stored name, '/', then its
-- ref. server/billing's schedule writes it from the row, and the trigger deletes by it.
ALTER TABLE store_subscriptions
  ADD COLUMN recheck_key TEXT NOT NULL GENERATED ALWAYS AS (store || '/' || ref) VIRTUAL;

CREATE TRIGGER store_subscription_recheck AFTER DELETE ON store_subscriptions BEGIN
  DELETE FROM deferred WHERE kind = 'store_recheck' /* enum server.v1.DeferredKind */ AND key = OLD.recheck_key;
END;
