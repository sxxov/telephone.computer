-- Where the server rings a device, and each login's web push endpoint on it (RFC §7.7, §7.8). A registration before
-- this held one endpoint per device, and no device had proven its token, so they go: each device registers again,
-- proving its token. server/identity writes these tables, and server/push reads them to ring.
DROP TABLE push_registrations;

-- Where the server rings a device: a gateway token the device has proven it holds, by echoing the challenge doorbell
-- sent to it. A token rings one device, the last to prove it. Revoking the device deletes its row in the same
-- transaction, through the cascade, and its logins' endpoints with it.
CREATE TABLE push_registrations (
  device_id TEXT PRIMARY KEY REFERENCES devices (id) ON DELETE CASCADE,
  gateway TEXT NOT NULL CHECK (gateway IN ('apns', 'apns_sandbox', 'fcm') /* enum api.v1.PushGateway */),
  -- The device's token at the gateway.
  token TEXT NOT NULL,
  -- When the doorbell for the server's own changes was last due, in Unix milliseconds; 0 before the first. The next
  -- is due 10 s after it at the earliest.
  rung_at INTEGER NOT NULL DEFAULT 0,
  UNIQUE (gateway, token)
) STRICT;

-- Each login's web push endpoint on a device: the reference the core minted at random for the login, never the
-- network's account id, and the digest of the endpoint's secret (shared/digest's PushSecret), which the push relay
-- looks a push up by. When the device's registration goes, so do its logins' rows, through the cascade, and their
-- endpoints stop working. A device keeps a few logins' endpoints at most (server/identity's loginsMax): a new login
-- past them replaces the one set longest ago.
CREATE TABLE push_logins (
  device_id TEXT NOT NULL REFERENCES push_registrations (device_id) ON DELETE CASCADE,
  login TEXT NOT NULL,
  secret TEXT NOT NULL UNIQUE,
  -- When the endpoint was last given, in Unix milliseconds.
  set_at INTEGER NOT NULL,
  -- When the login's doorbell was last due, in Unix milliseconds; 0 before the first. The next is due 10 s after it
  -- at the earliest.
  rung_at INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (device_id, login)
) STRICT;
