-- The rows with no network id: the sends from this device the network has not taken, which a failed or interrupted
-- one stays among until the user retries or deletes it, with its staged file. The bridge reads them for the files to
-- keep as it starts, and a chat's erase for the files to delete, so neither walks every message the chat or the phone
-- holds.
CREATE INDEX message_unsent ON message (chat_id) WHERE source_id IS NULL;
