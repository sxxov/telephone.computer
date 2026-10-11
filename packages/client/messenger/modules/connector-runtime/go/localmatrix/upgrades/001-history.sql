-- v1: Add device-local history request and checkpoint tables
CREATE TABLE local_history_checkpoint (
	network TEXT NOT NULL,
	account_id TEXT NOT NULL,
	portal_id TEXT NOT NULL,
	checkpoint_generation INTEGER NOT NULL DEFAULT 0 CHECK (checkpoint_generation >= 0),
	source_cursor TEXT,
	source_anchor TEXT,
	availability TEXT NOT NULL CHECK (availability IN ('unknown', 'more_available', 'source_exhausted', 'source_limited')),
	updated_at TEXT NOT NULL,
	PRIMARY KEY (network, account_id, portal_id)
);

CREATE TABLE local_history_request (
	network TEXT NOT NULL,
	account_id TEXT NOT NULL,
	portal_id TEXT NOT NULL,
	request_id TEXT NOT NULL,
	payload TEXT NOT NULL,
	expected_checkpoint INTEGER NOT NULL CHECK (expected_checkpoint >= 0),
	max_messages INTEGER NOT NULL CHECK (max_messages BETWEEN 1 AND 100),
	status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'waiting_for_source', 'cancelled', 'interrupted', 'failed')),
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL,
	PRIMARY KEY (network, account_id, portal_id, request_id),
	FOREIGN KEY (network, account_id, portal_id)
		REFERENCES local_history_checkpoint (network, account_id, portal_id)
);

CREATE UNIQUE INDEX local_history_one_active_request_per_chat
	ON local_history_request (network, account_id, portal_id)
	WHERE status IN ('queued', 'running', 'waiting_for_source');

CREATE INDEX local_history_request_latest
	ON local_history_request (network, account_id, portal_id, created_at DESC, request_id DESC);
