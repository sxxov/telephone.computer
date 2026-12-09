-- The usage ledger (RFC §7.5): one row per model call the server makes, failed calls included, as server/llm's Usage
-- reports it. It is what the cost per 1,000 messages is read from, divided by space_usage's committed counts, so it
-- needs no user: a row names no user, tenant, Space or chat, and holds no content. Account erasure has nothing to find
-- here, by construction, and the rows outlive every account.
CREATE TABLE usage_ledger (
  id INTEGER PRIMARY KEY,
  -- When the call returned, in Unix milliseconds.
  at INTEGER NOT NULL,
  task TEXT NOT NULL,
  model TEXT NOT NULL,
  outcome TEXT NOT NULL,
  -- Whether the provider reported the tokens; otherwise cost_micros is the most the call could have cost.
  known INTEGER NOT NULL,
  input_tokens INTEGER NOT NULL,
  cached_tokens INTEGER NOT NULL,
  output_tokens INTEGER NOT NULL,
  reasoning_tokens INTEGER NOT NULL,
  cost_micros INTEGER NOT NULL
) STRICT;
