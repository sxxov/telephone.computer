-- Store subscriptions as their stores last told the server, the Space each pays for, and the store notifications applied
-- lately (RFC §7.7). server/billing owns these tables; a Space's entitlement is the latest access its subscriptions give.

-- A subscription at a store, by the store's name for it.
CREATE TABLE store_subscriptions (
  store TEXT NOT NULL CHECK (store IN ('app_store', 'google_play') /* enum api.v1.Store */),
  -- Apple's original transaction id, the same through renewals and plan changes, or the Play purchase token.
  ref TEXT NOT NULL,
  -- The payer: the user the app named to the store at purchase, the first the store named.
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  -- The store's product: Apple's product id, or Play's "<product>/<base plan>".
  product TEXT NOT NULL,
  -- The plan the product pays for (STORE_PRODUCTS).
  plan TEXT NOT NULL CHECK (plan IN ('personal', 'team', 'company', 'enterprise') /* enum api.v1.Plan */),
  status TEXT NOT NULL CHECK (status IN ('active', 'grace', 'lapsed', 'refunded', 'revoked') /* enum api.v1.SubscriptionStatus */),
  -- When its access ends, or ended, in Unix milliseconds: never later than when it stopped paying.
  access_until INTEGER NOT NULL,
  -- When its billing period began, in Unix milliseconds, from which a Space's usage counts (BI-4).
  period_start INTEGER NOT NULL,
  -- When the store said what the row holds, in Unix milliseconds: an older word never undoes a newer one.
  said_at INTEGER NOT NULL,
  -- The Space it pays for; NULL until its payer has it pay for a Space they own, or after that Space is deleted.
  space_id TEXT REFERENCES spaces (id) ON DELETE SET NULL,
  PRIMARY KEY (store, ref)
) STRICT;

-- A Space's subscriptions, which give its entitlement.
CREATE INDEX store_subscriptions_space ON store_subscriptions (space_id) WHERE space_id IS NOT NULL;
-- A payer's subscriptions, which go with their account.
CREATE INDEX store_subscriptions_user ON store_subscriptions (user_id);

-- A store notification the server applied, by the store's id for it, so a redelivery changes nothing and costs no
-- call to the store. Kept 30 days, past the stores' retries: Apple's for 3 days, Pub/Sub's for 7.
CREATE TABLE store_events (
  store TEXT NOT NULL CHECK (store IN ('app_store', 'google_play') /* enum api.v1.Store */),
  id TEXT NOT NULL,
  -- When it was applied, in Unix milliseconds.
  received_at INTEGER NOT NULL,
  PRIMARY KEY (store, id)
) STRICT;

-- The notifications past their 30 days, which each apply removes.
CREATE INDEX store_events_received ON store_events (received_at);
