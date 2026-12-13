-- Each account's push channel on our server (proposal 0027). push_reference is how the account's doorbells and
-- endpoint name it to our server: a shared/random token (random.MakeToken), minted at its first registration and never
-- derived from the network's account id, so the server cannot link it to one; NULL until then. push_token_digest is
-- the digest (shared/digest's PushToken) of the gateway token the account's endpoint was last given for, or '' before
-- the first: an account whose digest differs from the token's registers again. The token itself stays in memory.
ALTER TABLE account ADD COLUMN push_reference TEXT CHECK (length(push_reference) = 43);

ALTER TABLE account ADD COLUMN push_token_digest TEXT NOT NULL DEFAULT '';

CREATE UNIQUE INDEX account_push_reference ON account (push_reference);
