-- v4: Persist a bounded, content-free expectation before history dispatch
CREATE TABLE local_history_page_expectation (
	network TEXT NOT NULL,
	account_id TEXT NOT NULL,
	portal_id TEXT NOT NULL,
	request_id TEXT NOT NULL,
	body TEXT NOT NULL CHECK (length(body) <= 65536),
	created_at TEXT NOT NULL,
	PRIMARY KEY (network, account_id, portal_id, request_id),
	FOREIGN KEY (network, account_id, portal_id, request_id)
		REFERENCES local_history_request (network, account_id, portal_id, request_id)
);
