-- The rows with no network id: the sends from this device the network has not taken, which a failed or interrupted
-- one stays among until the user retries or deletes it, with its staged file. The bridge reads them for the files to
-- keep as it starts, so its sweep walks the unsent rows alone, not every message the phone holds; a chat's erase reads
-- the same rows through message_source.
CREATE INDEX message_unsent ON message (chat_id) WHERE source_id IS NULL;
