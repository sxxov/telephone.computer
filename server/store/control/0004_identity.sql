-- Who signs in, their signed-in devices, and where each device is rung (RFC §7.7). server/identity owns these tables.

-- A person: one tenant (ID-2), whose files are named by id.
CREATE TABLE users (
  -- A random UUID.
  id TEXT PRIMARY KEY,
  -- The identity provider that vouched for them at their first sign-in.
  provider TEXT NOT NULL CHECK (provider IN ('apple', 'google', 'dev') /* enum api.v1.Provider */),
  -- The digest of the provider's account id, the token's sub (shared/digest's ProviderSubject): the server never keeps
  -- the account id itself.
  subject TEXT NOT NULL,
  -- When they first signed in, in Unix milliseconds.
  created_at INTEGER NOT NULL,
  UNIQUE (provider, subject)
) STRICT;

-- A signed-in device. Its session is bound to it: one per device, which ends when the row goes, at sign-out or revoke.
CREATE TABLE devices (
  -- A random UUID.
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  -- The digest of the session token (shared/digest's Session). Only the device holds the token.
  session TEXT NOT NULL UNIQUE,
  platform TEXT NOT NULL CHECK (platform IN ('ios', 'android', 'macos') /* enum api.v1.Platform */),
  -- The model as the platform names it, such as iPhone18,1.
  model TEXT NOT NULL,
  -- When it signed in, in Unix milliseconds.
  signed_in_at INTEGER NOT NULL
) STRICT;

-- A user's devices, in the order List answers them.
CREATE INDEX devices_user ON devices (user_id, signed_in_at);

-- Where the server rings a device, and the secret of its web push endpoint. Revoking the device deletes its row in the
-- same transaction, through the cascade. A gateway token rings one device: the last to set it.
CREATE TABLE push_registrations (
  device_id TEXT PRIMARY KEY REFERENCES devices (id) ON DELETE CASCADE,
  gateway TEXT NOT NULL CHECK (gateway IN ('apns', 'apns_sandbox', 'fcm') /* enum api.v1.PushGateway */),
  -- The device's token at the gateway.
  token TEXT NOT NULL,
  -- The digest of the endpoint's secret (shared/digest's PushSecret), which the push relay looks a push up by.
  secret TEXT NOT NULL UNIQUE,
  UNIQUE (gateway, token)
) STRICT;

-- The nonce of each ID token signed in with, so each token signs in once. A row is kept until no token carrying its
-- nonce could pass the checks again, and goes at a later sign-in.
CREATE TABLE sign_in_nonces (
  -- The token's nonce claim: the digest of the nonce the device made (shared/digest's SignInNonce).
  nonce TEXT PRIMARY KEY,
  -- When a token carrying it stops passing the checks, in Unix milliseconds.
  expires_at INTEGER NOT NULL
) STRICT;

CREATE INDEX sign_in_nonces_expiry ON sign_in_nonces (expires_at);
