export const sourceStatements: readonly string[] = [
  `CREATE TABLE source_messages (
    id TEXT PRIMARY KEY NOT NULL,
    chat_key TEXT NOT NULL,
    source_message_id TEXT NOT NULL,
    revision TEXT NOT NULL,
    sent_at TEXT NOT NULL,
    sender_ref TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('present', 'edited', 'deleted')),
    content_digest TEXT NOT NULL
      CHECK (length(content_digest) = 64 AND content_digest NOT GLOB '*[^0-9a-f]*'),
    UNIQUE (chat_key, source_message_id, revision)
  )`,
  `CREATE INDEX source_messages_chat_time ON source_messages(chat_key, sent_at, id)`,
];
