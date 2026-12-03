-- name: CheckUserExists :one
SELECT EXISTS (SELECT 1 FROM users WHERE id = @id) AS held;

-- name: CheckStoreEventSeen :one
-- Whether the server applied a store's notification already.
SELECT EXISTS (SELECT 1 FROM store_events WHERE store = @store AND id = @id) AS seen;

-- name: RecordStoreEvent :execrows
-- Records a store's notification as applied. No row is written when it was before: a redelivery.
INSERT INTO store_events (store, id, received_at) VALUES (@store, @id, @received_at)
ON CONFLICT (store, id) DO NOTHING;

-- name: ForgetStoreEvents :exec
-- Drops the notifications applied before a time, past the stores' retries.
DELETE FROM store_events WHERE received_at < @before;

-- name: ReadStoreSubscription :one
SELECT * FROM store_subscriptions WHERE store = @store AND ref = @ref;

-- name: PutStoreSubscription :execrows
-- Records what a store said of a subscription, unless it said something newer before. A subscription new to the
-- server pays for the Space that the one it replaces paid for, if any. The payer stays the first the store named.
INSERT INTO store_subscriptions (
  store, ref, user_id, product, plan, status, access_until, period_start, said_at, space_id
)
VALUES (
  @store, @ref, @user_id, @product, @plan, @status, @access_until, @period_start, @said_at,
  (SELECT old.space_id FROM store_subscriptions AS old WHERE old.store = @store AND old.ref = @replaces)
)
ON CONFLICT (store, ref) DO UPDATE SET product = excluded.product, plan = excluded.plan, status = excluded.status,
  access_until = excluded.access_until, period_start = excluded.period_start, said_at = excluded.said_at,
  space_id = coalesce(store_subscriptions.space_id, excluded.space_id)
WHERE excluded.said_at >= store_subscriptions.said_at;

-- name: LinkStoreSubscription :execrows
-- Has a subscription pay for a Space. No row is written when it pays for one already.
UPDATE store_subscriptions SET space_id = CAST(@space_id AS TEXT)
WHERE store = @store AND ref = @ref AND space_id IS NULL;

-- name: CheckSpacePaidByAnother :one
-- Whether a subscription other than this one gives a Space access past now.
SELECT EXISTS (
  SELECT 1 FROM store_subscriptions
  WHERE space_id = CAST(@space_id AS TEXT) AND NOT (store = @store AND ref = @ref) AND access_until > @now
) AS paid;

-- name: EntitleSpace :execrows
-- Sets how long a Space is paid for to the latest access its subscriptions give, unless a grant with no end pays for
-- it. No row is written when that is how long it was paid for.
INSERT INTO entitlements (space_id, until)
SELECT space_id, max(access_until) FROM store_subscriptions WHERE space_id = CAST(@space_id AS TEXT) GROUP BY space_id
ON CONFLICT (space_id) DO UPDATE SET until = excluded.until
WHERE entitlements.until IS NOT NULL AND entitlements.until != excluded.until;

-- name: PlanSpace :execrows
-- Sets a Space's plan to the plan of the subscription that gives it the latest access. No row is written when that was
-- its plan, or no subscription pays for it.
UPDATE spaces SET plan = (
  SELECT s.plan FROM store_subscriptions AS s WHERE s.space_id = CAST(@space_id AS TEXT)
  ORDER BY s.access_until DESC, s.said_at DESC LIMIT 1
)
WHERE id = CAST(@space_id AS TEXT) AND plan != coalesce((
  SELECT s.plan FROM store_subscriptions AS s WHERE s.space_id = CAST(@space_id AS TEXT)
  ORDER BY s.access_until DESC, s.said_at DESC LIMIT 1
), plan);

-- name: EndGrants :many
-- Ends every grant with no end at a time, and returns the Spaces they paid for.
UPDATE entitlements SET until = CAST(@now AS INTEGER) WHERE until IS NULL RETURNING space_id;
