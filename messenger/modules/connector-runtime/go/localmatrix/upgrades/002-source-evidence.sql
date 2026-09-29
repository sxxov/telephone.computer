-- v2: Preserve bounded source edit evidence separately from legacy local revision IDs
CREATE TABLE local_source_evidence (
	event_id TEXT PRIMARY KEY REFERENCES local_event(event_id) ON DELETE CASCADE,
	family TEXT NOT NULL CHECK (family = 'messenger_ls_edit'),
	token TEXT NOT NULL CHECK (length(token) BETWEEN 1 AND 19)
);
